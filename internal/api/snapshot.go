package api

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os/exec"
	"sync"
	"time"
)

const (
	snapshotTTL     = 2 * time.Second
	snapshotWorkers = 2 // decoding is the only CPU heavy thing Aerie does
)

type snapshots struct {
	once  sync.Once
	slots chan struct{}

	mu    sync.Mutex
	cache map[string]snapshot
}

type snapshot struct {
	at   time.Time
	jpeg []byte
}

// acquire waits for a decoder slot.
func (s *snapshots) acquire(ctx context.Context) (release func(), ok bool) {
	s.once.Do(func() {
		s.slots = make(chan struct{}, snapshotWorkers)
		s.cache = map[string]snapshot{}
	})
	select {
	case s.slots <- struct{}{}:
		return func() { <-s.slots }, true
	case <-ctx.Done():
		return nil, false
	}
}

// latest serves a recent still of a camera, decoded from the video in memory.
// ffmpeg reads and writes pipes only.
func (s *Server) latest(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	ring := s.n.Ring(name)
	if ring == nil {
		http.Error(w, "camera is not streaming on this node", http.StatusNotFound)
		return
	}
	ffmpeg, err := exec.LookPath(s.n.Config().Node.FFmpegPath)
	if err != nil {
		http.Error(w, "this node has no ffmpeg to make previews", http.StatusNotImplemented)
		return
	}
	release, ok := s.snaps.acquire(r.Context())
	if !ok {
		return
	}
	defer release()
	s.snaps.mu.Lock()
	snap := s.snaps.cache[name]
	s.snaps.mu.Unlock()
	if time.Since(snap.at) > snapshotTTL {
		cur, ok := ring.LiveStart()
		seg := ring.Segment(cur.Seq)
		if !ok || seg == nil {
			http.Error(w, "no video yet", http.StatusServiceUnavailable)
			return
		}
		jpeg, err := lastKeyframe(r.Context(), ffmpeg, seg.Reader())
		if err != nil || len(jpeg) == 0 {
			http.Error(w, "no frame could be decoded", http.StatusServiceUnavailable)
			return
		}
		snap = snapshot{time.Now(), jpeg}
		s.snaps.mu.Lock()
		s.snaps.cache[name] = snap
		s.snaps.mu.Unlock()
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(snap.jpeg)
}

// lastKeyframe decodes only the keyframes of an MPEG-TS stream and returns
// the newest one as a JPEG, at most 720 lines high.
func lastKeyframe(ctx context.Context, ffmpeg string, ts io.Reader) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-loglevel", "error",
		"-skip_frame", "nokey", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", "scale=-2:'min(720,ih)'", "-fps_mode", "passthrough",
		"-c:v", "mjpeg", "-q:v", "5", "-f", "image2pipe", "pipe:1")
	var out bytes.Buffer
	cmd.Stdin, cmd.Stdout = ts, &out
	err := cmd.Run()
	// A JPEG starts with FFD8FF, which cannot occur inside its data.
	if i := bytes.LastIndex(out.Bytes(), []byte{0xff, 0xd8, 0xff}); i >= 0 {
		// The open segment may end mid packet; a complete frame still counts.
		if j := out.Bytes()[i:]; bytes.HasSuffix(j, []byte{0xff, 0xd9}) {
			return j, nil
		}
	}
	return nil, err
}
