package upload

import (
	"container/heap"
	"context"
	"io"
	"log/slog"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/redact"
)

// Uploader sends closed segments to the sink. Segments that fail stay in
// memory and are retried with exponential backoff; if memory runs out first
// the buffer store evicts them.
type Uploader struct {
	node string
	log  *slog.Logger

	mu       sync.Mutex
	batches  map[*buffer.Ring]*batch
	draining bool
	cfg      config.StorageConfig
	sink     Sink
	queue    itemHeap
	wake     chan struct{}
	inflight int
	idle     *sync.Cond

	onUploaded func(Object)
	settle     func(string) time.Duration
	count      func(string, time.Time, time.Time) (int, bool)

	uploaded  atomic.Int64
	bytes     atomic.Int64
	failures  atomic.Int64
	lastError atomic.Pointer[string]
	lastOK    atomic.Int64
	failing   atomic.Int64 // since when, 0 = the latest upload worked
}

// Stats are reported by the API.
type Stats struct {
	Sink       string    `json:"sink"`
	Queued     int       `json:"queued"`
	InFlight   int       `json:"in_flight"`
	Uploaded   int64     `json:"uploaded"`
	Bytes      int64     `json:"bytes"`
	Failures   int64     `json:"failures"`
	LastError  string    `json:"last_error,omitempty"`
	LastUpload time.Time `json:"last_upload,omitzero"`
}

// batch collects a camera's recordings until they make a file of the smallest
// size that is wanted. They stay pending, so live view is not held back.
type batch struct {
	segs  []*buffer.Segment
	size  int64
	since time.Time
}

// batchGap ends a batch: the camera was away.
const batchGap = 2 * time.Second

type item struct {
	seg *buffer.Segment
	// more follow seg in the same file.
	more      []*buffer.Segment
	keyOf     uint64 // the segment the key was made from
	priority  int
	notBefore time.Time

	// Set at the first attempt, so that retries write the same object.
	key      string
	motion   int
	analysed bool
}

type itemHeap []*item

func (h itemHeap) Len() int { return len(h) }
func (h itemHeap) Less(i, j int) bool {
	// New segments (zero notBefore) come before retries; among equals,
	// higher priority cameras and then older segments go first.
	a, b := h[i], h[j]
	if !a.notBefore.Equal(b.notBefore) {
		return a.notBefore.Before(b.notBefore)
	}
	if a.priority != b.priority {
		return a.priority > b.priority
	}
	return a.seg.Start.Before(b.seg.Start)
}
func (h itemHeap) Swap(i, j int) { h[i], h[j] = h[j], h[i] }
func (h *itemHeap) Push(x any)   { *h = append(*h, x.(*item)) }
func (h *itemHeap) Pop() any {
	old := *h
	it := old[len(old)-1]
	*h = old[:len(old)-1]
	return it
}

// New makes an uploader for the given storage.
func New(node string, cfg config.StorageConfig, log *slog.Logger) (*Uploader, error) {
	sink, err := NewSink(cfg)
	if err != nil {
		return nil, err
	}
	u := &Uploader{node: node, log: log, cfg: cfg, sink: sink, wake: make(chan struct{}, 1), batches: map[*buffer.Ring]*batch{}}
	u.idle = sync.NewCond(&u.mu)
	return u, nil
}

// SetStorage switches to a new storage configuration (pool update).
func (u *Uploader) SetStorage(cfg config.StorageConfig) error {
	sink, err := NewSink(cfg)
	if err != nil {
		return err
	}
	u.mu.Lock()
	u.cfg, u.sink = cfg, sink
	if cfg.MinFileSize == 0 {
		u.flushLocked(time.Time{})
	}
	u.mu.Unlock()
	u.failing.Store(0)
	u.signal()
	return nil
}

// OnUploaded registers f, which learns where each recording was stored.
// Call it before Run.
func (u *Uploader) OnUploaded(f func(Object)) { u.onUploaded = f }

// OnMotion lets recordings be stored with the motion seen in them. settle is
// how long a camera's analysis lags behind its recording. Call before Run.
func (u *Uploader) OnMotion(settle func(camera string) time.Duration, count func(camera string, start, end time.Time) (int, bool)) {
	u.settle, u.count = settle, count
}

// Library returns the storage if it can be read back, or nil.
func (u *Uploader) Library() Library {
	u.mu.Lock()
	defer u.mu.Unlock()
	l, _ := u.sink.(Library)
	return l
}

// SetSink replaces the sink (tests).
func (u *Uploader) SetSink(s Sink) {
	u.mu.Lock()
	u.sink = s
	u.mu.Unlock()
}

// Enqueue schedules a closed segment for upload.
func (u *Uploader) Enqueue(s *buffer.Segment) {
	ring, size, priority := s.Ring(), s.Size(), s.Priority()
	u.mu.Lock()
	smallest := int64(u.cfg.MinFileSize)
	b := u.batches[ring]
	if b != nil && s.Start.Sub(b.segs[len(b.segs)-1].End()) > batchGap {
		u.pushLocked(ring, b, priority)
		b = nil
	}
	if b == nil {
		b = &batch{since: time.Now()}
		u.batches[ring] = b
	}
	b.segs, b.size = append(b.segs, s), b.size+size
	if b.size >= smallest || u.draining {
		u.pushLocked(ring, b, priority)
	}
	u.mu.Unlock()
	u.signal()
}

// pushLocked queues a batch as one file.
func (u *Uploader) pushLocked(ring *buffer.Ring, b *batch, priority int) {
	delete(u.batches, ring)
	it := &item{seg: b.segs[0], more: b.segs[1:], priority: priority}
	if f := u.settle; f != nil {
		if d := f(it.seg.Camera); d > 0 {
			it.notBefore = time.Now().Add(d)
		}
	}
	heap.Push(&u.queue, it)
}

// flushLocked queues the batches started before t (all when t is zero) and
// returns how long until the next one is due.
func (u *Uploader) flushLocked(t time.Time) time.Duration {
	next := time.Second
	for ring, b := range u.batches {
		due := b.since.Add(u.cfg.MaxFileWait.D())
		if t.IsZero() || !due.After(t) {
			u.pushLocked(ring, b, b.segs[0].Priority())
			next = 0
		} else {
			next = min(next, due.Sub(t))
		}
	}
	return next
}

func (u *Uploader) signal() {
	select {
	case u.wake <- struct{}{}:
	default:
	}
}

// Run uploads until ctx ends. Workers follow storage.concurrency.
func (u *Uploader) Run(ctx context.Context) {
	var wg sync.WaitGroup
	sem := make(chan struct{}, 64)
	for {
		it, wait := u.next()
		if it == nil {
			select {
			case <-ctx.Done():
				wg.Wait()
				return
			case <-u.wake:
			case <-time.After(wait):
			}
			continue
		}
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			u.requeue(it, time.Time{})
			wg.Wait()
			return
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			u.upload(ctx, it)
		}()
	}
}

// next pops the next ready item, or returns how long to wait.
func (u *Uploader) next() (*item, time.Duration) {
	u.mu.Lock()
	defer u.mu.Unlock()
	due := u.flushLocked(time.Now())
	if u.inflight >= max(u.cfg.Concurrency, 1) {
		return nil, 100 * time.Millisecond
	}
	for u.queue.Len() > 0 {
		it := u.queue[0]
		if d := time.Until(it.notBefore); d > 0 {
			return nil, min(d, max(due, 10*time.Millisecond))
		}
		heap.Pop(&u.queue)
		if !slices.ContainsFunc(append([]*buffer.Segment{it.seg}, it.more...), it.seg.Ring().Pending) {
			continue // evicted, or uploaded by an earlier attempt
		}
		u.inflight++
		return it, 0
	}
	u.idle.Broadcast()
	return nil, max(due, 10*time.Millisecond)
}

func (u *Uploader) requeue(it *item, at time.Time) {
	u.mu.Lock()
	it.notBefore = at
	heap.Push(&u.queue, it)
	u.mu.Unlock()
}

func (u *Uploader) upload(ctx context.Context, it *item) {
	defer func() {
		u.mu.Lock()
		u.inflight--
		u.idle.Broadcast()
		u.mu.Unlock()
		u.signal()
	}()
	ring := it.seg.Ring()
	// Some may have been evicted while waiting.
	var segs []*buffer.Segment
	for _, s := range append([]*buffer.Segment{it.seg}, it.more...) {
		if ring.BeginUpload(s) {
			segs = append(segs, s)
		}
	}
	if len(segs) == 0 {
		return
	}
	info := segs[0].Info()
	readers := []io.Reader{}
	info.Size = 0
	for _, s := range segs {
		i := s.Info()
		info.Size, info.End = info.Size+i.Size, i.End
		readers = append(readers, s.Reader())
	}
	end := func(ok bool) {
		for _, s := range segs {
			ring.EndUpload(s, ok)
		}
	}
	u.mu.Lock()
	sink, cfg := u.sink, u.cfg
	u.mu.Unlock()

	if it.key == "" || it.keyOf != info.Seq {
		it.keyOf = info.Seq
		if u.count != nil {
			it.motion, it.analysed = u.count(info.Camera, info.Start, info.End)
		}
		it.key = Key(cfg.Prefix, info.Camera, u.node, info.Start, info.Seq)
		// Where the next recording starts does not tell how long this is.
		if d := info.End.Sub(info.Start); len(it.more) > 0 || d > time.Minute {
			it.key = withDuration(it.key, d)
		}
		if it.analysed {
			it.key = withMotion(it.key, it.motion)
		}
	}
	key := it.key
	meta := map[string]string{
		"Camera":   info.Camera,
		"Node":     u.node,
		"Start":    info.Start.UTC().Format(time.RFC3339Nano),
		"End":      info.End.UTC().Format(time.RFC3339Nano),
		"Keyframe": strconv.FormatBool(info.Keyframe),
	}
	if it.analysed {
		meta["Motion"] = strconv.Itoa(it.motion)
	}
	pctx, cancel := context.WithTimeout(ctx, cfg.Timeout.D()+time.Duration(info.Size/(256<<10))*time.Second) // more for large files
	var ref string
	var err error
	if lib, ok := sink.(Library); ok {
		ref, err = lib.PutRef(pctx, key, io.MultiReader(readers...), info.Size, meta)
	} else {
		err = sink.Put(pctx, key, io.MultiReader(readers...), info.Size, meta)
	}
	cancel()
	if err == nil {
		// Before EndUpload frees it, so it is always found somewhere.
		if u.onUploaded != nil && ref != "" {
			u.onUploaded(Object{Camera: info.Camera, Start: info.Start, End: info.End, Size: info.Size, Ref: ref,
				Motion: it.motion, Analysed: it.analysed})
		}
		end(true)
		u.uploaded.Add(1)
		u.bytes.Add(info.Size)
		u.lastOK.Store(time.Now().UnixNano())
		u.failing.Store(0)
		return
	}
	end(false)
	u.failures.Add(1)
	u.failing.CompareAndSwap(0, time.Now().UnixNano())
	msg := redact.String(err.Error())
	u.lastError.Store(&msg)
	backoff := time.Second << min(info.Attempts, 10)
	if mb := cfg.MaxBackoff.D(); backoff > mb {
		backoff = mb
	}
	if u.log != nil {
		u.log.Warn("upload failed; segment stays in memory", "camera", info.Camera, "seq", info.Seq,
			"attempt", info.Attempts, "retry_in", backoff, "err", msg)
	}
	u.requeue(it, time.Now().Add(backoff))
}

// FailingSince is zero unless the latest upload failed.
func (u *Uploader) FailingSince() time.Time {
	if t := u.failing.Load(); t > 0 {
		return time.Unix(0, t)
	}
	return time.Time{}
}

// Drain waits until nothing is queued or in flight, or ctx ends.
// Flush sends everything waiting now, without the settle delay that motion
// analysis needs, and reports whether it all went before ctx ended. It is used
// before memory is made smaller, so video is not evicted unuploaded.
func (u *Uploader) Flush(ctx context.Context) bool {
	u.mu.Lock()
	for i := range u.queue {
		u.queue[i].notBefore = time.Time{}
	}
	for ring, b := range u.batches {
		u.pushLocked(ring, b, b.segs[0].Priority())
	}
	u.mu.Unlock()
	return u.Drain(ctx)
}

func (u *Uploader) Drain(ctx context.Context) bool {
	done := make(chan struct{})
	go func() {
		u.mu.Lock()
		u.draining = true
		u.flushLocked(time.Time{})
		u.signal()
		for (u.queue.Len() > 0 || u.inflight > 0) && ctx.Err() == nil {
			u.idle.Wait()
		}
		u.mu.Unlock()
		close(done)
	}()
	stop := context.AfterFunc(ctx, func() {
		u.mu.Lock()
		u.idle.Broadcast()
		u.mu.Unlock()
	})
	defer stop()
	select {
	case <-done:
		return ctx.Err() == nil
	case <-ctx.Done():
		return false
	}
}

// Stats returns a snapshot.
func (u *Uploader) Stats() Stats {
	u.mu.Lock()
	st := Stats{Sink: u.sink.Name(), Queued: u.queue.Len(), InFlight: u.inflight}
	for _, b := range u.batches {
		st.Queued += len(b.segs)
	}
	u.mu.Unlock()
	st.Uploaded = u.uploaded.Load()
	st.Bytes = u.bytes.Load()
	st.Failures = u.failures.Load()
	if p := u.lastError.Load(); p != nil {
		st.LastError = *p
	}
	if t := u.lastOK.Load(); t > 0 {
		st.LastUpload = time.Unix(0, t)
	}
	return st
}
