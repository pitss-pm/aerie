package upload

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
)

// Several uploads read through one limiter: together they may send no more
// than its rate, however many there are.
func TestLimiterSharesOneRate(t *testing.T) {
	var l limiter
	l.set(1_000_000) // 1 MB a second
	const per, workers = 50_000, 4
	start := time.Now()
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := l.wait(context.Background(), per); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	// 4 x 50 KB is 200 KB, which takes 200 ms at the shared rate; each
	// upload alone would take 50 ms.
	if elapsed := time.Since(start); elapsed < 120*time.Millisecond {
		t.Fatalf("%d uploads of %d bytes took %v: the rate is not shared", workers, per, elapsed)
	}
}

// A new rate applies to the reads that follow, in both directions, and time
// booked at the old rate is forgotten.
func TestLimiterRateChangeApplies(t *testing.T) {
	var l limiter
	l.set(64 << 10)
	if got, want := l.chunk(), (64<<10)/10; got != want {
		t.Fatalf("chunk at 64 KiB/s = %d, want %d", got, want)
	}
	// Two seconds of sending were booked at the slow rate.
	l.mu.Lock()
	l.next = time.Now().Add(2 * time.Second)
	l.mu.Unlock()
	l.set(1 << 20)
	if got := l.chunk(); got != maxRead {
		t.Fatalf("chunk at 1 MiB/s = %d, want %d", got, maxRead)
	}
	start := time.Now()
	if err := l.wait(context.Background(), 32<<10); err != nil {
		t.Fatal(err)
	}
	// At the new rate this is 32 ms; the old booking would make it about two
	// seconds.
	if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
		t.Fatalf("a faster rate kept the old booking: %v", elapsed)
	}

	// And a slower one is used too.
	l.set(1 << 20)
	l.mu.Lock()
	l.next = time.Now().Add(10 * time.Millisecond)
	l.mu.Unlock()
	l.set(64 << 10)
	start = time.Now()
	if err := l.wait(context.Background(), 32<<10); err != nil {
		t.Fatal(err)
	}
	// 32 KB at 64 KiB/s is half a second, not the 10 ms that were booked.
	if elapsed := time.Since(start); elapsed < 300*time.Millisecond {
		t.Fatalf("a slower rate kept the old booking: %v", elapsed)
	}
}

func TestLimiterWaitStopsWhenContextEnds(t *testing.T) {
	var l limiter
	l.set(64 << 10)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- l.wait(ctx, 64<<10) }() // a second at this rate
	time.Sleep(20 * time.Millisecond)
	start := time.Now()
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want context.Canceled", err)
		}
		if elapsed := time.Since(start); elapsed > 300*time.Millisecond {
			t.Fatalf("cancel took %v", elapsed)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("wait did not return after cancel")
	}
}

// A local disk is not the network: the same limit is ignored there.
func TestDiskStorageIsNotLimited(t *testing.T) {
	disk, err := New("n", config.StorageConfig{Type: "disk", Disk: config.DiskConfig{Path: t.TempDir()}, MaxUploadRate: 64 << 10}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := disk.limit.chunk(); got != 0 {
		t.Fatalf("disk chunk = %d, want no limit", got)
	}
	start := time.Now()
	if err := disk.limit.wait(context.Background(), 1<<20); err != nil {
		t.Fatal(err)
	}
	if elapsed := time.Since(start); elapsed > 100*time.Millisecond {
		t.Fatalf("disk waited %v", elapsed)
	}

	net, err := New("n", config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: "http://example.invalid/{key}", Method: "PUT"},
		MaxUploadRate: 64 << 10}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if net.limit.chunk() == 0 {
		t.Fatal("http storage was not limited")
	}
}

// A new storage configuration changes the rate of the uploads that follow,
// also to none for a local disk.
func TestSetStorageChangesTheLimit(t *testing.T) {
	cfg := config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: "http://example.invalid/{key}", Method: "PUT"},
		MaxUploadRate: 64 << 10}
	u, err := New("n", cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	if u.limit.chunk() == 0 {
		t.Fatal("the configured limit was not used")
	}
	cfg.MaxUploadRate = 1 << 20
	if err := u.SetStorage(cfg); err != nil {
		t.Fatal(err)
	}
	if got := u.limit.chunk(); got != maxRead {
		t.Fatalf("chunk after the change = %d, want %d", got, maxRead)
	}
	if err := u.SetStorage(config.StorageConfig{Type: "disk", Disk: config.DiskConfig{Path: t.TempDir()},
		MaxUploadRate: 1 << 20}); err != nil {
		t.Fatal(err)
	}
	if got := u.limit.chunk(); got != 0 {
		t.Fatalf("disk chunk after the change = %d, want no limit", got)
	}
}

// A limited upload is really slowed, and its timeout grows with the limit so
// that the slowness is not mistaken for a stuck upload.
func TestUploaderWithLimitIsSlowedButDoesNotTimeOut(t *testing.T) {
	const data = 64 << 10
	var got atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n, _ := io.Copy(io.Discard, r.Body)
		got.Store(n)
	}))
	defer srv.Close()

	cfg := config.StorageConfig{Type: "http", HTTP: config.HTTPSink{URL: srv.URL + "/{key}", Method: "PUT"},
		Concurrency: 1, MaxUploadRate: 128 << 10, Timeout: config.Duration(100 * time.Millisecond),
		MaxBackoff: config.Duration(50 * time.Millisecond)}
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

	start := time.Now()
	ring.Cut(time.Now(), true)
	if _, err := ring.Write(bytes.Repeat([]byte{1}, data)); err != nil {
		t.Fatal(err)
	}
	ring.Close(time.Now())
	dctx, dcancel := context.WithTimeout(ctx, 5*time.Second)
	defer dcancel()
	if !u.Drain(dctx) {
		t.Fatal("drain timed out: a limited upload must not be taken for a stuck one")
	}
	if elapsed := time.Since(start); elapsed < 300*time.Millisecond {
		t.Fatalf("%d bytes at 128 KiB/s took only %v", data, elapsed)
	}
	if got.Load() != data {
		t.Fatalf("storage got %d bytes, want %d", got.Load(), data)
	}
	if s := u.Stats(); s.Failures != 0 || s.Uploaded != 1 {
		t.Fatalf("stats: %+v", s)
	}
}
