package upload

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"

	"aerie/internal/config"
)

// webDAV uploads with PUT, creating missing collections with MKCOL.
type webDAV struct {
	cfg    config.WebDAVConfig
	base   *url.URL
	client *http.Client

	mu   sync.Mutex
	made map[string]bool
}

func newWebDAV(c config.WebDAVConfig) (*webDAV, error) {
	u, err := url.Parse(c.URL)
	if err != nil {
		return nil, err
	}
	return &webDAV{cfg: c, base: u, client: &http.Client{}, made: map[string]bool{}}, nil
}

func (w *webDAV) Name() string { return "webdav://" + w.base.Host }

func (w *webDAV) request(ctx context.Context, method, p string, body io.Reader) (*http.Request, error) {
	target := strings.TrimRight(w.base.String(), "/") + "/" + escapePath(p)
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err == nil && w.cfg.Username != "" {
		req.SetBasicAuth(w.cfg.Username, w.cfg.Password)
	}
	return req, err
}

func (w *webDAV) Put(ctx context.Context, key string, r io.Reader, size int64, _ map[string]string) error {
	dir := path.Dir(key)
	if err := w.mkdirs(ctx, dir); err != nil {
		return err
	}
	req, err := w.request(ctx, http.MethodPut, key, r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "video/mp2t")
	_, err = do(w.client, req, nil)
	if c := statusOf(err); c == http.StatusNotFound || c == http.StatusConflict {
		// A collection was removed: create it again on the retry.
		w.mu.Lock()
		clear(w.made)
		w.mu.Unlock()
	}
	return err
}

func (w *webDAV) mkdirs(ctx context.Context, dir string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if dir == "." || w.made[dir] {
		return nil
	}
	at := ""
	for _, name := range strings.Split(dir, "/") {
		at = path.Join(at, name)
		if w.made[at] {
			continue
		}
		req, err := w.request(ctx, "MKCOL", at+"/", nil)
		if err != nil {
			return err
		}
		// 405 means it is already there.
		if _, err := do(w.client, req, nil); err != nil && statusOf(err) != http.StatusMethodNotAllowed {
			return err
		}
		w.made[at] = true
	}
	return nil
}
