// Package upload sends closed segments from memory to cloud storage.
package upload

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"aerie/internal/config"
)

// Sink stores one object. Implementations must stream from r and must not
// spool to disk.
type Sink interface {
	Put(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) error
	Name() string
}

// Object is a recording in storage. Ref is how the storage finds it again.
type Object struct {
	Camera     string
	Start, End time.Time // End is zero when the storage does not know it
	Size       int64
	Ref        string
	// Motion counts the areas that moved, if the video was analysed.
	Motion   int
	Analysed bool
}

// Library is a Sink that can also find, read and delete recordings, which
// playback and retention need.
type Library interface {
	Sink
	PutRef(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) (ref string, err error)
	// List reports recordings stored after from, in pages.
	List(ctx context.Context, from time.Time, page func([]Object) error) error
	Open(ctx context.Context, ref string) (io.ReadCloser, error)
	Delete(ctx context.Context, ref string) error
	// Quota returns total = 0 when there is no known limit.
	Quota(ctx context.Context) (total, used int64, err error)
	// LoadSettings returns what SaveSettings stored, or nil if nothing was.
	LoadSettings(ctx context.Context) ([]byte, error)
	SaveSettings(ctx context.Context, b []byte) error
}

// NewSink builds the sink for a storage configuration.
func NewSink(cfg config.StorageConfig) (Sink, error) {
	switch cfg.Type {
	case "s3":
		return newS3(cfg.S3, cfg.Prefix)
	case "http":
		return &HTTPSink{cfg: cfg.HTTP, client: &http.Client{}}, nil
	case "gdrive":
		return newGDrive(cfg.GDrive), nil
	case "disk":
		return newDisk(cfg.Disk, cfg.Prefix), nil
	case "onedrive":
		return newOneDrive(cfg.OneDrive), nil
	case "dropbox":
		return newDropbox(cfg.Dropbox), nil
	case "webdav":
		return newWebDAV(cfg.WebDAV)
	case "azure":
		return newAzure(cfg.Azure)
	case "discard":
		return Discard{}, nil
	}
	return nil, fmt.Errorf("unknown storage type %q", cfg.Type)
}

// Discard drops everything; useful for memory-only deployments and tests.
type Discard struct{}

func (Discard) Name() string { return "discard" }
func (Discard) Put(_ context.Context, _ string, r io.Reader, _ int64, _ map[string]string) error {
	_, err := io.Copy(io.Discard, r)
	return err
}

// S3Sink uploads to S3 or an S3 compatible service.
type S3Sink struct {
	client *minio.Client
	bucket string
	prefix string
}

func newS3(c config.S3Config, prefix string) (*S3Sink, error) {
	endpoint := c.Endpoint
	if endpoint == "" {
		endpoint = "s3.amazonaws.com"
	}
	secure := !c.Insecure
	if u, err := url.Parse(endpoint); err == nil && u.Host != "" {
		endpoint = u.Host
		secure = u.Scheme == "https"
	}
	var creds *credentials.Credentials
	if c.AccessKey != "" {
		creds = credentials.NewStaticV4(c.AccessKey, c.SecretKey, "")
	} else {
		// Environment variables or the instance role.
		creds = credentials.NewChainCredentials([]credentials.Provider{
			&credentials.EnvAWS{}, &credentials.EnvMinio{}, &credentials.IAM{},
		})
	}
	opts := &minio.Options{Creds: creds, Secure: secure, Region: c.Region}
	if c.PathStyle {
		opts.BucketLookup = minio.BucketLookupPath
	}
	cl, err := minio.New(endpoint, opts)
	if err != nil {
		return nil, err
	}
	return &S3Sink{client: cl, bucket: c.Bucket, prefix: strings.Trim(prefix, "/")}, nil
}

func (s *S3Sink) Name() string { return "s3://" + s.bucket }

func (s *S3Sink) Put(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) error {
	// Segments are far below the multipart threshold, so this is a single
	// PUT streamed from memory.
	_, err := s.client.PutObject(ctx, s.bucket, key, r, size, minio.PutObjectOptions{
		ContentType:  "video/mp2t",
		UserMetadata: meta,
	})
	return err
}

func (s *S3Sink) PutRef(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) (string, error) {
	return key, s.Put(ctx, key, r, size, meta)
}

// List walks the bucket camera by camera. A listing has no metadata, so the
// end of a recording is left for the caller to work out.
func (s *S3Sink) List(ctx context.Context, from time.Time, page func([]Object) error) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	root := ""
	if s.prefix != "" {
		root = s.prefix + "/"
	}
	for dir := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: root}) {
		if dir.Err != nil {
			return dir.Err
		}
		if !strings.HasSuffix(dir.Key, "/") {
			continue
		}
		opts := minio.ListObjectsOptions{Prefix: dir.Key, Recursive: true}
		if !from.IsZero() {
			opts.StartAfter = dir.Key + from.UTC().Format("2006/01/02/15")
		}
		var out []Object
		for o := range s.client.ListObjects(ctx, s.bucket, opts) {
			if o.Err != nil {
				return o.Err
			}
			cam, start, ok := ParseKey(s.prefix, o.Key)
			if !ok {
				continue
			}
			motion, analysed := keyMotion(o.Key)
			if out = append(out, Object{Camera: cam, Start: start, End: keyEnd(o.Key, start), Size: o.Size, Ref: o.Key, Motion: motion, Analysed: analysed}); len(out) == 1000 {
				if err := page(out); err != nil {
					return err
				}
				out = nil
			}
		}
		if err := page(out); err != nil {
			return err
		}
	}
	return nil
}

func (s *S3Sink) Open(ctx context.Context, ref string) (io.ReadCloser, error) {
	return s.client.GetObject(ctx, s.bucket, ref, minio.GetObjectOptions{})
}

func (s *S3Sink) Delete(ctx context.Context, ref string) error {
	if _, _, ok := ParseKey(s.prefix, ref); !ok {
		return fmt.Errorf("s3: %q is not a recording", ref)
	}
	return s.client.RemoveObject(ctx, s.bucket, ref, minio.RemoveObjectOptions{})
}

func (s *S3Sink) Quota(context.Context) (total, used int64, err error) { return 0, 0, nil }

// settingsKey cannot be taken for a recording: see ParseKey.
func (s *S3Sink) settingsKey() string { return path.Join(s.prefix, "_aerie", "settings.json") }

func (s *S3Sink) LoadSettings(ctx context.Context) ([]byte, error) {
	o, err := s.client.GetObject(ctx, s.bucket, s.settingsKey(), minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	defer o.Close()
	b, err := io.ReadAll(io.LimitReader(o, 1<<20))
	if minio.ToErrorResponse(err).Code == "NoSuchKey" {
		return nil, nil
	}
	return b, err
}

func (s *S3Sink) SaveSettings(ctx context.Context, b []byte) error {
	_, err := s.client.PutObject(ctx, s.bucket, s.settingsKey(), bytes.NewReader(b), int64(len(b)), minio.PutObjectOptions{ContentType: "application/json"})
	return err
}

// HTTPSink sends each segment with one HTTP request.
type HTTPSink struct {
	cfg    config.HTTPSink
	client *http.Client
}

func (h *HTTPSink) Name() string {
	if u, err := url.Parse(h.cfg.URL); err == nil {
		return u.Scheme + "://" + u.Host
	}
	return "http"
}

func (h *HTTPSink) Put(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) error {
	target := strings.ReplaceAll(h.cfg.URL, "{key}", escapePath(key))
	req, err := http.NewRequestWithContext(ctx, h.cfg.Method, target, r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "video/mp2t")
	for k, v := range meta {
		req.Header.Set("X-Aerie-"+k, v)
	}
	for k, v := range h.cfg.Headers {
		req.Header.Set(k, v)
	}
	resp, err := h.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("%s %s: %s", h.cfg.Method, h.Name(), resp.Status)
	}
	return nil
}

func escapePath(key string) string {
	parts := strings.Split(key, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}

const keyTime = "20060102T150405.000Z"

// ParseKey reads what Key wrote, and rejects anything else.
func ParseKey(prefix, key string) (camera string, start time.Time, ok bool) {
	if p := strings.Trim(prefix, "/"); p != "" {
		if key, ok = strings.CutPrefix(key, p+"/"); !ok {
			return "", time.Time{}, false
		}
	}
	parts := strings.Split(key, "/")
	if len(parts) != 6 || !strings.HasSuffix(parts[5], ".ts") {
		return "", time.Time{}, false
	}
	stamp, _, _ := strings.Cut(parts[5], "_")
	start, err := time.Parse(keyTime, stamp)
	if err != nil || start.Format("2006/01/02/15") != strings.Join(parts[1:5], "/") {
		return "", time.Time{}, false
	}
	return parts[0], start, true
}

// withDuration adds how long a recording is: ..._seq_d60000.ts.
func withDuration(key string, d time.Duration) string {
	return strings.TrimSuffix(key, ".ts") + "_d" + strconv.FormatInt(d.Milliseconds(), 10) + ".ts"
}

// keyEnd is zero when the key does not say.
func keyEnd(key string, start time.Time) time.Time {
	parts := strings.Split(strings.TrimSuffix(key[strings.LastIndex(key, "/")+1:], ".ts"), "_")
	if len(parts) > 1 {
		if _, ok := keyMotion(key); ok {
			parts = parts[:len(parts)-1]
		}
	}
	if v, ok := strings.CutPrefix(parts[len(parts)-1], "d"); ok && len(parts) > 3 {
		if ms, err := strconv.ParseUint(v, 10, 31); err == nil {
			return start.Add(time.Duration(ms) * time.Millisecond)
		}
	}
	return time.Time{}
}

// withMotion adds the motion in a recording to its key, as a listing of S3
// shows nothing but keys: ..._seq_m12.ts.
func withMotion(key string, n int) string {
	return strings.TrimSuffix(key, ".ts") + "_m" + strconv.Itoa(n) + ".ts"
}

func keyMotion(key string) (int, bool) {
	stem := strings.TrimSuffix(key, ".ts")
	if i := strings.LastIndex(stem, "_m"); i >= 0 {
		n, err := strconv.ParseUint(stem[i+2:], 10, 31)
		return int(n), err == nil
	}
	return 0, false
}

// Key is the object key of a segment:
// prefix/camera/YYYY/MM/DD/HH/YYYYMMDDTHHMMSS.mmmZ_node_seq.ts (UTC).
func Key(prefix, camera, node string, start time.Time, seq uint64) string {
	t := start.UTC()
	k := fmt.Sprintf("%s/%s/%s_%s_%d.ts", camera, t.Format("2006/01/02/15"), t.Format(keyTime), node, seq)
	if p := strings.Trim(prefix, "/"); p != "" {
		k = p + "/" + k
	}
	return k
}
