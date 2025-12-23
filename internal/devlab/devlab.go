// Package devlab provides a test RTSP server, synthetic cameras and an
// in-memory S3 server for development and end-to-end tests. It is not used
// by the aerie binary.
package devlab

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os/exec"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/bluenviron/gortsplib/v5"
	"github.com/bluenviron/gortsplib/v5/pkg/base"
	"github.com/bluenviron/gortsplib/v5/pkg/description"
	"github.com/bluenviron/gortsplib/v5/pkg/format"
	"github.com/johannesboyne/gofakes3"
	"github.com/johannesboyne/gofakes3/backend/s3mem"
	"github.com/pion/rtp"
)

// RTSPServer relays published streams to readers, one stream per path.
type RTSPServer struct {
	Addr string
	srv  *gortsplib.Server

	mu      sync.RWMutex
	streams map[string]*published
}

type published struct {
	stream    *gortsplib.ServerStream
	publisher *gortsplib.ServerSession
}

// StartRTSP serves RTSP over TCP on addr (e.g. "127.0.0.1:0").
func StartRTSP(addr string) (*RTSPServer, error) {
	if strings.HasSuffix(addr, ":0") {
		l, err := net.Listen("tcp", addr)
		if err != nil {
			return nil, err
		}
		addr = l.Addr().String()
		l.Close()
	}
	s := &RTSPServer{Addr: addr, streams: map[string]*published{}}
	s.srv = &gortsplib.Server{Handler: s, RTSPAddress: addr}
	if err := s.srv.Start(); err != nil {
		return nil, err
	}
	return s, nil
}

// Close stops the server.
func (s *RTSPServer) Close() { s.srv.Close() }

// URL of a path on this server.
func (s *RTSPServer) URL(path string) string { return "rtsp://" + s.Addr + "/" + path }

// Ready reports whether a publisher is live on path.
func (s *RTSPServer) Ready(path string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	_, ok := s.streams[path]
	return ok
}

func clean(p string) string { return strings.Trim(p, "/") }

func (s *RTSPServer) OnSessionClose(ctx *gortsplib.ServerHandlerOnSessionCloseCtx) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for path, p := range s.streams {
		if p.publisher == ctx.Session {
			p.stream.Close()
			delete(s.streams, path)
		}
	}
}

func (s *RTSPServer) OnDescribe(ctx *gortsplib.ServerHandlerOnDescribeCtx) (*base.Response, *gortsplib.ServerStream, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if p, ok := s.streams[clean(ctx.Path)]; ok {
		return &base.Response{StatusCode: base.StatusOK}, p.stream, nil
	}
	return &base.Response{StatusCode: base.StatusNotFound}, nil, nil
}

func (s *RTSPServer) OnAnnounce(ctx *gortsplib.ServerHandlerOnAnnounceCtx) (*base.Response, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	path := clean(ctx.Path)
	if old, ok := s.streams[path]; ok {
		old.stream.Close()
		old.publisher.Close()
	}
	st := &gortsplib.ServerStream{Server: s.srv, Desc: ctx.Description}
	if err := st.Initialize(); err != nil {
		return &base.Response{StatusCode: base.StatusBadRequest}, err
	}
	s.streams[path] = &published{stream: st, publisher: ctx.Session}
	return &base.Response{StatusCode: base.StatusOK}, nil
}

func (s *RTSPServer) OnSetup(ctx *gortsplib.ServerHandlerOnSetupCtx) (*base.Response, *gortsplib.ServerStream, error) {
	if ctx.Session.State() == gortsplib.ServerSessionStatePreRecord {
		return &base.Response{StatusCode: base.StatusOK}, nil, nil
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if p, ok := s.streams[clean(ctx.Path)]; ok {
		return &base.Response{StatusCode: base.StatusOK}, p.stream, nil
	}
	return &base.Response{StatusCode: base.StatusNotFound}, nil, nil
}

func (s *RTSPServer) OnPlay(*gortsplib.ServerHandlerOnPlayCtx) (*base.Response, error) {
	return &base.Response{StatusCode: base.StatusOK}, nil
}

func (s *RTSPServer) OnRecord(ctx *gortsplib.ServerHandlerOnRecordCtx) (*base.Response, error) {
	s.mu.RLock()
	var st *gortsplib.ServerStream
	for _, p := range s.streams {
		if p.publisher == ctx.Session {
			st = p.stream
		}
	}
	s.mu.RUnlock()
	ctx.Session.OnPacketRTPAny(func(m *description.Media, _ format.Format, pkt *rtp.Packet) {
		if st != nil {
			st.WritePacketRTP(m, pkt)
		}
	})
	return &base.Response{StatusCode: base.StatusOK}, nil
}

// TestCamera publishes a synthetic 25 fps H.264 (or H.265) camera with a
// keyframe every second to url until ctx ends.
func TestCamera(ctx context.Context, url, codec string) *exec.Cmd {
	if codec == "" {
		codec = "libx264"
	}
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin", "-re",
		"-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25",
		"-c:v", codec, "-preset", "ultrafast", "-tune", "zerolatency", "-g", "25", "-bf", "0"}
	if codec == "libx265" {
		args = append(args, "-x265-params", "log-level=error")
	}
	args = append(args, "-f", "rtsp", "-rtsp_transport", "tcp", url)
	return exec.CommandContext(ctx, "ffmpeg", args...)
}

// S3 is an in-memory S3 server.
type S3 struct {
	URL     string
	Bucket  string
	backend *s3mem.Backend
	srv     *http.Server
}

// StartS3 serves an in-memory S3 with one bucket on addr.
func StartS3(addr, bucket string) (*S3, error) {
	backend := s3mem.New()
	if err := backend.CreateBucket(bucket); err != nil {
		return nil, err
	}
	l, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, err
	}
	srv := &http.Server{Handler: gofakes3.New(backend).Server(), ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(l)
	return &S3{URL: "http://" + l.Addr().String(), Bucket: bucket, backend: backend, srv: srv}, nil
}

// Close stops the server.
func (s *S3) Close() { s.srv.Close() }

// Object is a stored object.
type Object struct {
	Key  string
	Size int64
}

// Objects lists everything in the bucket, sorted by key.
func (s *S3) Objects() []Object {
	l, err := s.backend.ListBucket(s.Bucket, &gofakes3.Prefix{}, gofakes3.ListBucketPage{})
	if err != nil {
		return nil
	}
	var out []Object
	for _, c := range l.Contents {
		out = append(out, Object{Key: c.Key, Size: c.Size})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out
}

// Get returns an object's bytes.
func (s *S3) Get(key string) ([]byte, error) {
	o, err := s.backend.GetObject(s.Bucket, key, nil)
	if err != nil {
		return nil, err
	}
	defer o.Contents.Close()
	return io.ReadAll(o.Contents)
}

// String describes the lab.
func (s *S3) String() string { return fmt.Sprintf("s3 %s bucket %s", s.URL, s.Bucket) }
