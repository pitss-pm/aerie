package buffer

import (
	"bytes"
	"io"
	"sync/atomic"
	"testing"
	"time"

	"aerie/internal/config"
)

func fill(r *Ring, t time.Time, n int, b byte) {
	r.Cut(t, true)
	r.Write(bytes.Repeat([]byte{b}, n))
}

func TestRingLifecycle(t *testing.T) {
	var budget atomic.Int64
	budget.Store(1 << 30)
	st := NewStore(budget.Load, nil)
	var closed []*Segment
	st.OnSegmentClosed(func(s *Segment) { closed = append(closed, s) })
	r := st.Ring("cam", config.BufferConfig{HotWindow: config.Duration(20 * time.Second)}, true)

	t0 := time.Now().Add(-time.Minute)
	fill(r, t0, 1000, 'a')
	fill(r, t0.Add(10*time.Second), 1000, 'b')
	r.Close(t0.Add(20 * time.Second))
	if len(closed) != 2 {
		t.Fatalf("closed %d segments, want 2", len(closed))
	}
	data, _ := io.ReadAll(closed[0].Reader())
	if !bytes.Equal(data, bytes.Repeat([]byte{'a'}, 1000)) {
		t.Fatal("segment content mismatch")
	}
	if st.Used() != 2000 {
		t.Fatalf("used %d after compaction, want 2000", st.Used())
	}
	// Upload both: the first is outside the 20s hot window and is freed.
	for _, s := range closed {
		if !r.BeginUpload(s) {
			t.Fatal("BeginUpload failed")
		}
		r.EndUpload(s, true)
	}
	if got := len(r.Segments()); got != 0 {
		// Both ended more than 20s before now.
		t.Fatalf("%d segments left, want 0", got)
	}
	if st.Used() != 0 {
		t.Fatalf("used %d, want 0", st.Used())
	}
}

func TestReclaimOrder(t *testing.T) {
	var budget atomic.Int64
	budget.Store(1 << 30)
	st := NewStore(budget.Load, nil)
	var closed []*Segment
	st.OnSegmentClosed(func(s *Segment) { closed = append(closed, s) })
	hot := config.BufferConfig{HotWindow: config.Duration(time.Hour)}
	low := st.Ring("low", hot, true)
	high := st.Ring("high", config.BufferConfig{HotWindow: config.Duration(time.Hour), Priority: 10}, true)
	t0 := time.Now()
	for i := 0; i < 3; i++ {
		fill(low, t0.Add(time.Duration(i)*time.Second), 1000, 'l')
		fill(high, t0.Add(time.Duration(i)*time.Second), 1000, 'h')
	}
	low.Close(t0.Add(5 * time.Second))
	high.Close(t0.Add(5 * time.Second))
	// Upload the first segment of each camera.
	for _, s := range closed {
		if s.Seq == 1 {
			s.ring.BeginUpload(s)
			s.ring.EndUpload(s, true)
		}
	}
	if st.Used() != 6000 {
		t.Fatalf("used %d", st.Used())
	}
	// Shrink so that two segments must go: both uploaded ones go first,
	// before any pending video is lost.
	budget.Store(4000)
	st.Reclaim()
	if s := st.Stats(); s.EvictedUploaded != 2 || s.EvictedPending != 0 {
		t.Fatalf("stats %+v", s)
	}
	// One more must go: the low priority camera loses its oldest pending.
	budget.Store(3000)
	st.Reclaim()
	if s := st.Stats(); s.EvictedPending != 1 {
		t.Fatalf("stats %+v", s)
	}
	if low.Status().SegmentsDropped != 1 || high.Status().SegmentsDropped != 0 {
		t.Fatalf("low %+v high %+v", low.Status(), high.Status())
	}
}

func TestMaxPending(t *testing.T) {
	st := NewStore(func() int64 { return 1 << 30 }, nil)
	r := st.Ring("cam", config.BufferConfig{MaxPending: 2500}, true)
	t0 := time.Now()
	for i := 0; i < 5; i++ {
		fill(r, t0.Add(time.Duration(i)*time.Second), 1000, 'x')
	}
	r.Close(t0.Add(10 * time.Second))
	r.Cut(t0.Add(11*time.Second), true) // enforcement runs on cut
	if p := r.Status().PendingBytes; p > 2500 {
		t.Fatalf("pending %d over cap", p)
	}
}

func TestMemoryOnlyCamera(t *testing.T) {
	st := NewStore(func() int64 { return 1 << 30 }, nil)
	called := false
	st.OnSegmentClosed(func(*Segment) { called = true })
	r := st.Ring("cam", config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
	fill(r, time.Now(), 10, 'x')
	r.Close(time.Now())
	if called {
		t.Fatal("memory-only camera queued an upload")
	}
	if r.Segments()[0].State != "retained" {
		t.Fatalf("state %s", r.Segments()[0].State)
	}
}

func TestLiveRead(t *testing.T) {
	st := NewStore(func() int64 { return 1 << 30 }, nil)
	r := st.Ring("cam", config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
	r.Cut(time.Now(), true)
	r.Write([]byte("hello "))
	c, ok := r.LiveStart()
	if !ok {
		t.Fatal("no live start")
	}
	var got bytes.Buffer
	data, c, wait := r.Read(c)
	for _, d := range data {
		got.Write(d)
	}
	if wait != nil || got.String() != "hello " {
		t.Fatalf("got %q", got.String())
	}
	_, _, wait = r.Read(c)
	if wait == nil {
		t.Fatal("expected to wait")
	}
	go func() {
		r.Cut(time.Now(), true)
		r.Write([]byte("world"))
	}()
	<-wait
	deadline := time.Now().Add(time.Second)
	for got.Len() < len("hello world") && time.Now().Before(deadline) {
		data, c, wait = r.Read(c)
		for _, d := range data {
			got.Write(d)
		}
		if wait != nil {
			select {
			case <-wait:
			case <-time.After(100 * time.Millisecond):
			}
		}
	}
	if got.String() != "hello world" {
		t.Fatalf("got %q", got.String())
	}
}

func TestChunkBoundaries(t *testing.T) {
	st := NewStore(func() int64 { return 1 << 30 }, nil)
	r := st.Ring("cam", config.BufferConfig{}, true)
	var closed *Segment
	st.OnSegmentClosed(func(s *Segment) { closed = s })
	r.Cut(time.Now(), true)
	want := make([]byte, int(chunkSize.Load())*2+123)
	for i := range want {
		want[i] = byte(i * 7)
	}
	for p := want; len(p) > 0; {
		n := min(len(p), 1000)
		r.Write(p[:n])
		p = p[n:]
	}
	r.Close(time.Now())
	got, _ := io.ReadAll(closed.Reader())
	if !bytes.Equal(got, want) {
		t.Fatal("content mismatch across chunks")
	}
	var buf bytes.Buffer
	io.Copy(&buf, closed.Reader())
	if !bytes.Equal(buf.Bytes(), want) {
		t.Fatal("WriteTo mismatch")
	}
}
