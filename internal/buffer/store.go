package buffer

import (
	"context"
	"log/slog"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"aerie/internal/config"
)

// Store holds every camera's ring and keeps their total under the budget.
type Store struct {
	budget func() int64
	log    *slog.Logger

	used      atomic.Int64
	reclaimCh chan struct{}

	mu       sync.Mutex
	rings    map[string]*Ring
	onClosed func(*Segment)

	evictedUploaded atomic.Int64
	evictedPending  atomic.Int64
}

// NewStore makes a store; budget returns the current limit in bytes.
func NewStore(budget func() int64, log *slog.Logger) *Store {
	return &Store{budget: budget, log: log, rings: map[string]*Ring{}, reclaimCh: make(chan struct{}, 1)}
}

// OnSegmentClosed sets the callback for segments that need uploading.
func (st *Store) OnSegmentClosed(fn func(*Segment)) {
	st.mu.Lock()
	st.onClosed = fn
	st.mu.Unlock()
}

// Used is the memory held by all rings.
func (st *Store) Used() int64 { return st.used.Load() }

// Ring returns the camera's ring, creating it if needed.
func (st *Store) Ring(camera string, cfg config.BufferConfig, upload bool) *Ring {
	st.mu.Lock()
	r, ok := st.rings[camera]
	if !ok {
		r = newRing(st, camera, cfg, upload)
		st.rings[camera] = r
		st.mu.Unlock()
		return r
	}
	st.mu.Unlock()
	r.SetConfig(cfg, upload)
	return r
}

// Get returns the camera's ring, or nil.
func (st *Store) Get(camera string) *Ring {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.rings[camera]
}

// Rings returns all rings sorted by camera.
func (st *Store) Rings() []*Ring {
	st.mu.Lock()
	out := make([]*Ring, 0, len(st.rings))
	for _, r := range st.rings {
		out = append(out, r)
	}
	st.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].camera < out[j].camera })
	return out
}

// RemoveIfEmpty forgets a ring that has nothing left in it.
func (st *Store) RemoveIfEmpty(camera string) bool {
	st.mu.Lock()
	defer st.mu.Unlock()
	r, ok := st.rings[camera]
	if !ok {
		return true
	}
	if r.Empty() {
		delete(st.rings, camera)
		return true
	}
	return false
}

func (st *Store) addUsage(d int64) {
	if d == 0 {
		return
	}
	if st.used.Add(d) > st.budget() {
		select {
		case st.reclaimCh <- struct{}{}:
		default:
		}
	}
}

func (st *Store) segmentClosed(s *Segment) {
	st.mu.Lock()
	fn := st.onClosed
	st.mu.Unlock()
	if fn != nil {
		fn(s)
	}
}

// Run trims hot windows and reclaims memory until ctx ends.
func (st *Store) Run(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			now := time.Now()
			for _, r := range st.Rings() {
				r.Trim(now)
			}
			st.Reclaim()
		case <-st.reclaimCh:
			st.Reclaim()
		}
	}
}

type candidate struct {
	ring     *Ring
	seg      *Segment
	priority int
	class    int
}

// Reclaim evicts segments until usage is under the budget. Order:
//  1. uploaded / memory-only segments (the hot window), lowest priority and
//     oldest first;
//  2. segments still waiting for upload, lowest priority and oldest first.
//     These are lost, and counted as dropped.
//
// Open segments and segments being uploaded are never evicted.
func (st *Store) Reclaim() {
	budget := st.budget()
	if st.used.Load() <= budget {
		return
	}
	var cands []candidate
	for _, r := range st.Rings() {
		r.mu.Lock()
		for _, s := range r.segs {
			switch s.state {
			case Uploaded, Retained:
				cands = append(cands, candidate{r, s, r.cfg.Priority, 0})
			case Pending:
				cands = append(cands, candidate{r, s, r.cfg.Priority, 1})
			}
		}
		r.mu.Unlock()
	}
	sort.SliceStable(cands, func(i, j int) bool {
		a, b := cands[i], cands[j]
		if a.class != b.class {
			return a.class < b.class
		}
		if a.priority != b.priority {
			return a.priority < b.priority
		}
		return a.seg.Start.Before(b.seg.Start)
	})
	var lostSegs int
	var lostBytes int64
	for _, c := range cands {
		if st.used.Load() <= budget {
			break
		}
		c.ring.mu.Lock()
		state := c.seg.state
		if state != Uploaded && state != Retained && state != Pending {
			c.ring.mu.Unlock()
			continue
		}
		size := c.seg.size
		freed := c.ring.dropLocked(c.seg)
		c.ring.mu.Unlock()
		st.used.Add(-freed)
		if state == Pending {
			st.evictedPending.Add(1)
			lostSegs++
			lostBytes += size
		} else {
			st.evictedUploaded.Add(1)
		}
	}
	if lostSegs > 0 && st.log != nil {
		st.log.Warn("memory budget exceeded: dropped video that was not uploaded yet",
			"segments", lostSegs, "bytes", config.FormatBytes(lostBytes), "budget", config.FormatBytes(budget))
	}
}

// StoreStats summarises evictions.
type StoreStats struct {
	Used            int64 `json:"used"`
	EvictedUploaded int64 `json:"evicted_from_hot_window"`
	EvictedPending  int64 `json:"evicted_before_upload"`
}

// Stats returns eviction counters.
func (st *Store) Stats() StoreStats {
	return StoreStats{Used: st.Used(), EvictedUploaded: st.evictedUploaded.Load(), EvictedPending: st.evictedPending.Load()}
}
