package upload

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
)

func TestKey(t *testing.T) {
	ts := time.Date(2026, 12, 20, 13, 4, 5, 678e6, time.UTC)
	got := Key("/cams/", "front", "pixel-7", ts, 42)
	want := "cams/front/2026/12/20/13/20261220T130405.678Z_pixel-7_42.ts"
	if got != want {
		t.Fatalf("got %s", got)
	}
}

func TestHTTPUploadRetriesAndKeepsSegmentInMemory(t *testing.T) {
	var fail atomic.Bool
	fail.Store(true)
	var mu sync.Mutex
	got := map[string]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fail.Load() {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		got[r.URL.Path] = string(b) + "|" + r.Header.Get("X-Aerie-Camera")
		mu.Unlock()
	}))
	defer srv.Close()

	cfg := config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: srv.URL + "/up/{key}", Method: "PUT"},
		Concurrency: 2, Timeout: config.Duration(5 * time.Second), MaxBackoff: config.Duration(200 * time.Millisecond)}
	u, err := New("n1", cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	st := buffer.NewStore(func() int64 { return 1 << 30 }, nil)
	st.OnSegmentClosed(u.Enqueue)
	ring := st.Ring("cam", config.BufferConfig{}, true)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go u.Run(ctx)

	ring.Cut(time.Now(), true)
	ring.Write([]byte("video-bytes"))
	ring.Close(time.Now())

	time.Sleep(300 * time.Millisecond)
	if u.Stats().Failures == 0 {
		t.Fatal("expected failures while storage is down")
	}
	if s := ring.Status(); s.PendingCount != 1 {
		t.Fatalf("segment should still be pending in memory: %+v", s)
	}
	fail.Store(false)
	dctx, dcancel := context.WithTimeout(ctx, 5*time.Second)
	defer dcancel()
	if !u.Drain(dctx) {
		t.Fatal("drain timed out")
	}
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 1 {
		t.Fatalf("got %d uploads", len(got))
	}
	for path, body := range got {
		if !strings.HasPrefix(path, "/up/cam/") || body != "video-bytes|cam" {
			t.Fatalf("bad upload %s %s", path, body)
		}
	}
	// Uploaded, hot window 0: freed.
	if st.Used() != 0 {
		t.Fatalf("memory not freed: %d", st.Used())
	}
}
