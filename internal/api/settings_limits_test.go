package api

import (
	"encoding/json"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/node"
)

// PUT /api/aerie/settings/upload-limits saves the limits, GET shows them,
// bad values are refused, and a later storage change keeps them.
func TestUploadLimitsSettings(t *testing.T) {
	cfg, err := config.Parse([]byte("node: {id: n}\napi: {token: s3cret}"))
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.DiscardHandler)
	n, err := node.New(cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	a := &nvrAPI{s: New(n), log: log}

	put := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("PUT", "/api/aerie/settings/upload-limits", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		a.putUploadLimits(rec, req)
		return rec
	}

	if rec := put(`{"max_rate": 2000000, "concurrency": 8}`); rec.Code != 200 {
		t.Fatalf("put: %d %s", rec.Code, rec.Body.String())
	}
	if got := n.Pool().Storage; got.MaxUploadRate != 2_000_000 || got.Concurrency != 8 {
		t.Fatalf("pool: %+v", got)
	}

	rec := httptest.NewRecorder()
	a.getSettings(rec, httptest.NewRequest("GET", "/api/aerie/settings", nil))
	var shown struct {
		Limits struct {
			MaxRate     int64 `json:"max_rate"`
			Concurrency int   `json:"concurrency"`
		} `json:"limits"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &shown); err != nil {
		t.Fatal(err)
	}
	if shown.Limits.MaxRate != 2_000_000 || shown.Limits.Concurrency != 8 {
		t.Fatalf("settings show: %+v", shown.Limits)
	}

	for _, body := range []string{
		`{"max_rate": 1024, "concurrency": 4}`,
		`{"max_rate": 0, "concurrency": 0}`,
		`{"max_rate": 0, "concurrency": 65}`,
	} {
		rec := put(body)
		if rec.Code != 400 || !strings.Contains(rec.Body.String(), `"message"`) {
			t.Errorf("%s: %d %s", body, rec.Code, rec.Body.String())
		}
	}
	if got := n.Pool().Storage; got.MaxUploadRate != 2_000_000 || got.Concurrency != 8 {
		t.Fatalf("a refused setting changed the pool: %+v", got)
	}

	// Changing storage from the settings page keeps the limits.
	rec = httptest.NewRecorder()
	req := httptest.NewRequest("PUT", "/api/aerie/settings/storage", strings.NewReader(`{"type":"discard","prefix":""}`))
	req.Header.Set("Content-Type", "application/json")
	a.putStorage(rec, req)
	if rec.Code != 200 {
		t.Fatalf("put storage: %d %s", rec.Code, rec.Body.String())
	}
	if got := n.Pool().Storage; got.Type != "discard" || got.MaxUploadRate != 2_000_000 || got.Concurrency != 8 {
		t.Fatalf("after the storage change: %+v", got)
	}

	// And they can still be changed afterwards.
	if rec := put(`{"max_rate": 0, "concurrency": 2}`); rec.Code != 200 {
		t.Fatalf("put after the storage change: %d %s", rec.Code, rec.Body.String())
	}
	if got := n.Pool().Storage; got.MaxUploadRate != 0 || got.Concurrency != 2 {
		t.Fatalf("pool after the second put: %+v", got)
	}
}
