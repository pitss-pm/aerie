// Package upload sends closed segments from memory to cloud storage.
package upload

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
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

// NewSink builds the sink for a storage configuration.
func NewSink(cfg config.StorageConfig) (Sink, error) {
	switch cfg.Type {
	case "s3":
		return newS3(cfg.S3)
	case "http":
		return &HTTPSink{cfg: cfg.HTTP, client: &http.Client{}}, nil
	case "gdrive":
		return newGDrive(cfg.GDrive), nil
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
}

func newS3(c config.S3Config) (*S3Sink, error) {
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
	return &S3Sink{client: cl, bucket: c.Bucket}, nil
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

// Key is the object key of a segment:
// prefix/camera/YYYY/MM/DD/HH/YYYYMMDDTHHMMSS.mmmZ_node_seq.ts (UTC).
func Key(prefix, camera, node string, start time.Time, seq uint64) string {
	t := start.UTC()
	k := fmt.Sprintf("%s/%s/%s_%s_%d.ts", camera, t.Format("2006/01/02/15"), t.Format("20060102T150405.000Z"), node, seq)
	if p := strings.Trim(prefix, "/"); p != "" {
		k = p + "/" + k
	}
	return k
}
