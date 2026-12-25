package upload

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"path"
	"strings"

	"github.com/minio/minio-go/v7"
)

// maxDoc bounds a document read back. The events are the largest: 500 of them
// with their pictures take about 75 MB.
const maxDoc = 512 << 20

// readDoc reads a whole document, and fails on one over limit rather than
// return a part of it.
func readDoc(r io.Reader, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("the document is larger than %d MiB", limit>>20)
	}
	return b, nil
}

// Documents is storage that also keeps a few named files of Aerie's own, such
// as the events, apart from the recordings.
type Documents interface {
	// LoadDoc returns nil when there is no such document.
	LoadDoc(ctx context.Context, name string) ([]byte, error)
	SaveDoc(ctx context.Context, name string, b []byte) error
}

func (s *S3Sink) docKey(name string) string { return path.Join(s.prefix, "_aerie", name) }

func (s *S3Sink) LoadDoc(ctx context.Context, name string) ([]byte, error) {
	o, err := s.client.GetObject(ctx, s.bucket, s.docKey(name), minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	defer o.Close()
	b, err := readDoc(o, maxDoc)
	if minio.ToErrorResponse(err).Code == "NoSuchKey" {
		return nil, nil
	}
	return b, err
}

func (s *S3Sink) SaveDoc(ctx context.Context, name string, b []byte) error {
	_, err := s.client.PutObject(ctx, s.bucket, s.docKey(name), bytes.NewReader(b), int64(len(b)), minio.PutObjectOptions{ContentType: "application/json"})
	return err
}

func (d *diskSink) LoadDoc(_ context.Context, name string) ([]byte, error) {
	r, err := d.open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	b, err := r.ReadFile(path.Join("_aerie", name))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return b, err
}

func (d *diskSink) SaveDoc(_ context.Context, name string, b []byte) error {
	r, err := d.open()
	if err != nil {
		return err
	}
	defer r.Close()
	if err := r.MkdirAll("_aerie", 0o755); err != nil {
		return err
	}
	return writeFile(r, path.Join("_aerie", name), bytes.NewReader(b))
}

// docFile finds the newest document of that name, or "".
func (g *gDrive) docFile(ctx context.Context, name string) (string, error) {
	quoted := strings.ReplaceAll(strings.ReplaceAll(name, `\`, `\\`), `'`, `\'`)
	q := url.Values{"q": {"appProperties has { key='AerieKind' and value='document' } and name = 'aerie-" + quoted + "' and trashed = false"},
		"orderBy": {"modifiedTime desc"}, "pageSize": {"1"}, "fields": {"files(id)"},
		"supportsAllDrives": {"true"}, "includeItemsFromAllDrives": {"true"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.api+"/drive/v3/files?"+q.Encode(), nil)
	if err != nil {
		return "", err
	}
	var res struct {
		Files []struct {
			ID string `json:"id"`
		} `json:"files"`
	}
	if _, err := g.auth.send(req, &res); err != nil || len(res.Files) == 0 {
		return "", err
	}
	return res.Files[0].ID, nil
}

func (g *gDrive) LoadDoc(ctx context.Context, name string) ([]byte, error) {
	id, err := g.docFile(ctx, name)
	if err != nil || id == "" {
		return nil, err
	}
	body, err := g.Open(ctx, id)
	if err != nil {
		return nil, err
	}
	defer body.Close()
	return readDoc(body, maxDoc)
}

func (g *gDrive) SaveDoc(ctx context.Context, name string, b []byte) error {
	id, err := g.docFile(ctx, name)
	if err != nil {
		return err
	}
	if id == "" {
		_, err = g.create(ctx, g.root, "aerie-"+name, "application/json", bytes.NewReader(b), int64(len(b)), map[string]string{"AerieKind": "document"})
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, g.api+"/upload/drive/v3/files/"+url.PathEscape(id)+"?uploadType=media&supportsAllDrives=true", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	_, err = g.auth.send(req, nil)
	return err
}
