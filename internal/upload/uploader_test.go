package upload

import (
	"context"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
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

// A retry asks about motion again: the first attempt can happen before
// analysis caught up, and the key must not stay without the suffix.
func TestRetryAddsMotionToKey(t *testing.T) {
	var fail atomic.Bool
	fail.Store(true)
	var mu sync.Mutex
	got := map[string]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fail.Load() {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		io.Copy(io.Discard, r.Body)
		mu.Lock()
		got[r.URL.Path] = r.Header.Get("X-Aerie-Motion")
		mu.Unlock()
	}))
	defer srv.Close()

	cfg := config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: srv.URL + "/up/{key}", Method: "PUT"},
		Concurrency: 1, Timeout: config.Duration(5 * time.Second), MaxBackoff: config.Duration(50 * time.Millisecond)}
	u, err := New("n1", cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	u.OnMotion(func(string) time.Duration { return 0 }, func(string, time.Time, time.Time) (int, bool) {
		if calls.Add(1) == 1 {
			return 0, false // the analysis has not caught up yet
		}
		return 3, true
	})
	st := buffer.NewStore(func() int64 { return 1 << 30 }, nil)
	st.OnSegmentClosed(u.Enqueue)
	ring := st.Ring("cam", config.BufferConfig{}, true)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go u.Run(ctx)

	ring.Cut(time.Now(), true)
	ring.Write([]byte("video-bytes"))
	ring.Close(time.Now())

	waitFor(t, "the first upload to fail", func() bool { return u.Stats().Failures > 0 })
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
	for path, motion := range got {
		if !strings.Contains(path, "_m3.ts") || motion != "3" {
			t.Fatalf("retried upload %s with motion %q", path, motion)
		}
	}
}

func TestJoinedFiles(t *testing.T) {
	var mu sync.Mutex
	got := map[string]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		got[r.URL.Path] = string(b)
		mu.Unlock()
	}))
	defer srv.Close()
	cfg := config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: srv.URL + "/{key}", Method: "PUT"}, Concurrency: 1,
		Timeout: config.Duration(5 * time.Second), MaxBackoff: config.Duration(time.Second),
		MinFileSize: 10, MaxFileWait: config.Duration(400 * time.Millisecond)}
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
	uploads := func() (out []string) {
		mu.Lock()
		defer mu.Unlock()
		for _, k := range slices.Sorted(maps.Keys(got)) {
			out = append(out, got[k])
		}
		return
	}
	at := time.Date(2026, 12, 20, 13, 0, 0, 0, time.UTC)
	seg := func(from int, data string) {
		ring.Cut(at.Add(time.Duration(from)*time.Second), true)
		ring.Write([]byte(data))
		ring.Close(at.Add(time.Duration(from+10) * time.Second))
	}

	seg(0, "aaaaaa")
	time.Sleep(100 * time.Millisecond)
	if len(uploads()) != 0 || u.Stats().Queued != 1 {
		t.Fatalf("too early: %q", uploads())
	}
	seg(10, "bbbbbb") // enough
	seg(20, "cc")     // waits for the time limit
	time.Sleep(900 * time.Millisecond)
	if g := uploads(); !slices.Equal(g, []string{"aaaaaabbbbbb", "cc"}) {
		t.Fatalf("%q", g)
	}
	mu.Lock()
	first := slices.Sorted(maps.Keys(got))[0]
	mu.Unlock()
	if _, start, ok := ParseKey("", strings.TrimPrefix(first, "/")); !ok || !start.Equal(at) || !keyEnd(first, start).Equal(at.Add(20*time.Second)) {
		t.Fatalf("%s: %v %v %v", first, ok, start, keyEnd(first, start))
	}

	seg(40, "dd") // a gap: not joined with what follows
	seg(70, "ee")
	dctx, dcancel := context.WithTimeout(ctx, 5*time.Second)
	defer dcancel()
	if !u.Drain(dctx) {
		t.Fatal("drain timed out")
	}
	if g := uploads(); !slices.Equal(g, []string{"aaaaaabbbbbb", "cc", "dd", "ee"}) {
		t.Fatalf("%q", g)
	}
	if st.Used() != 0 {
		t.Fatalf("memory not freed: %d", st.Used())
	}
}

func TestKeyEnd(t *testing.T) {
	at := time.Date(2026, 12, 20, 13, 0, 0, 0, time.UTC)
	for _, node := range []string{"n", "my_d5", "a_m3"} {
		k := Key("p", "yard", node, at, 7)
		if !keyEnd(k, at).IsZero() {
			t.Errorf("%s: a length out of nowhere", k)
		}
		k = withDuration(k, 90*time.Second)
		for _, k := range []string{k, withMotion(k, 4)} {
			if !keyEnd(k, at).Equal(at.Add(90 * time.Second)) {
				t.Errorf("%s: %v", k, keyEnd(k, at))
			}
		}
	}
}

// waitFor polls cond until it holds or a few seconds pass.
func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if cond() {
			return
		}
	}
	t.Fatalf("timed out waiting for %s", what)
}

// Activity shows an upload while it is sent, then the log and the camera's
// totals once it finishes.
func TestActivityShowsUploadsAndLog(t *testing.T) {
	release := make(chan struct{})
	var mu sync.Mutex
	block := true
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		mu.Lock()
		wait := block
		block = false
		mu.Unlock()
		if wait {
			<-release
		}
	}))
	defer srv.Close()
	cfg := config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: srv.URL + "/{key}", Method: "PUT"},
		Concurrency: 1, Timeout: config.Duration(5 * time.Second), MaxBackoff: config.Duration(50 * time.Millisecond)}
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

	waitFor(t, "the upload in progress", func() bool {
		a := u.Activity()
		return len(a.InProgress) == 1 && a.InProgress[0].Camera == "cam" && a.InProgress[0].Size == int64(len("video-bytes"))
	})
	if a := u.Activity(); len(a.Cameras) != 1 || a.Cameras[0].InFlightFiles != 1 || a.Cameras[0].Camera != "cam" {
		t.Fatalf("queue while sending: %+v", a.Cameras)
	}
	close(release)
	waitFor(t, "the upload log", func() bool {
		a := u.Activity()
		return len(a.Log) == 1 && a.Log[0].OK && a.Log[0].Camera == "cam"
	})
	a := u.Activity()
	if len(a.Log) != 1 || a.Log[0].Size != int64(len("video-bytes")) || a.Log[0].Sent != int64(len("video-bytes")) || a.Log[0].Attempt < 1 {
		t.Fatalf("log: %+v", a.Log)
	}
	if len(a.Cameras) != 1 || a.Cameras[0].Uploaded != 1 || a.Cameras[0].UploadedBytes != int64(len("video-bytes")) || !a.Cameras[0].LastUpload.After(time.Time{}) {
		t.Fatalf("camera totals: %+v", a.Cameras)
	}
	if len(a.InProgress) != 0 {
		t.Fatalf("still in progress: %+v", a.InProgress)
	}
}

// Flush sends a batch that would otherwise wait for its file to fill, as
// happens before memory limits are made smaller.
func TestFlushSendsWaitingVideo(t *testing.T) {
	var got atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		got.Add(1)
	}))
	defer srv.Close()
	cfg := config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: srv.URL + "/{key}", Method: "PUT"},
		Concurrency: 1, Timeout: config.Duration(5 * time.Second), MaxBackoff: config.Duration(50 * time.Millisecond),
		MinFileSize: 1 << 20, MaxFileWait: config.Duration(time.Hour)}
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
	time.Sleep(200 * time.Millisecond)
	if got.Load() != 0 {
		t.Fatal("uploaded without a flush")
	}
	fctx, fcancel := context.WithTimeout(ctx, 5*time.Second)
	defer fcancel()
	if !u.Flush(fctx) || got.Load() != 1 {
		t.Fatalf("flush: %d uploads", got.Load())
	}
}

// Flush with an already cancelled context gives up at once and leaves the
// segments pending in memory, so nothing is lost.
func TestFlushCancelledLeavesSegmentsPending(t *testing.T) {
	u, err := New("n1", config.StorageConfig{Type: "discard"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	st := buffer.NewStore(func() int64 { return 1 << 30 }, nil)
	st.OnSegmentClosed(u.Enqueue)
	ring := st.Ring("cam", config.BufferConfig{}, true)
	ring.Cut(time.Now(), true)
	ring.Write([]byte("video-bytes"))
	ring.Close(time.Now())

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if u.Flush(ctx) {
		t.Fatal("flush with a cancelled context reported success")
	}
	if s := ring.Status(); s.PendingCount != 1 || s.PendingBytes != int64(len("video-bytes")) {
		t.Fatalf("segments were not left pending: %+v", s)
	}
	if st := u.Stats(); st.Uploaded != 0 || st.Queued != 1 {
		t.Fatalf("stats after the cancelled flush: %+v", st)
	}
}
