// Package archive knows every recording: those still in memory and those in
// cloud storage. The index lives in memory and is rebuilt from the storage's
// own listing at start, so there is no local database.
package archive

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sort"
	"sync"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/redact"
	"aerie/internal/upload"
)

const (
	// unknownLength is assumed for a recording whose end is not known.
	unknownLength = 10 * time.Second
	longest       = 60 * time.Second
	// reach is how far back a recording that overlaps a time may start.
	reach        = 2 * time.Hour
	cacheBytes   = 64 << 20
	maxRecording = 512 << 20
)

// ErrGone means the recording is neither in memory nor in storage.
var ErrGone = errors.New("recording not found")

// Recording is one segment of a camera.
type Recording struct {
	Start, End time.Time
	Size       int64
	// Motion counts the areas that moved, if the video was analysed.
	Motion   int
	Analysed bool
}

type entry struct {
	start, end int64 // Unix milliseconds
	size       int64
	ref        string
	motion     int32 // -1 = not analysed
}

type cacheKey struct {
	camera string
	start  int64
}

type cached struct {
	ready chan struct{}
	data  []byte
	err   error
	used  time.Time
}

// Archive is the index.
type Archive struct {
	log  *slog.Logger
	ring func(camera string) *buffer.Ring
	// motion tells what was seen in video that is still in memory.
	motion func(camera string, start, end time.Time) (int, bool)

	mu      sync.RWMutex
	lib     upload.Library
	gen     int // changes with the storage, so late results are ignored
	cameras map[string][]entry
	bytes   map[string]int64
	ready   bool
	err     string
	total   int64
	used    int64
	deleted int64
	freed   int64
	lastLow time.Time

	policy   func() Policy
	settings *Settings // saved in the UI; nil = use the configuration
	loaded   bool      // settings have been looked up

	cmu       sync.Mutex
	cache     map[cacheKey]*cached
	cacheSize int64

	wake chan struct{}
}

// Stats are reported by the API.
type Stats struct {
	Supported    bool           `json:"supported"`
	Ready        bool           `json:"ready"` // the storage has been listed
	Recordings   int            `json:"recordings"`
	Bytes        int64          `json:"bytes"`
	Cameras      map[string]Use `json:"cameras"`
	QuotaTotal   int64          `json:"quota_total,omitempty"`
	QuotaUsed    int64          `json:"quota_used,omitempty"`
	Deleted      int64          `json:"deleted"`
	DeletedBytes int64          `json:"deleted_bytes"`
	LastError    string         `json:"last_error,omitempty"`
}

// Use is one camera's share.
type Use struct {
	Recordings int       `json:"recordings"`
	Bytes      int64     `json:"bytes"`
	Oldest     time.Time `json:"oldest,omitzero"`
}

// New makes an empty index. ring finds a camera's memory buffer.
func New(ring func(string) *buffer.Ring, log *slog.Logger) *Archive {
	return &Archive{log: log, ring: ring, cameras: map[string][]entry{}, bytes: map[string]int64{},
		cache: map[cacheKey]*cached{}, wake: make(chan struct{}, 1)}
}

// OnMotion sets where to ask about video that is not in storage yet. Call
// before use.
func (a *Archive) OnMotion(f func(camera string, start, end time.Time) (int, bool)) { a.motion = f }

func motionOf(n int, analysed bool) int32 {
	if !analysed {
		return -1
	}
	return int32(min(n, 1<<30))
}

// Generation changes whenever the storage is switched, so caches keyed by it
// never mix recordings from two storages. Call before use, or anywhere.
func (a *Archive) Generation() int {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.gen
}

// Library returns the storage in use, for reading and writing backups.
// It errors when no storage is configured. Unlike manage it does not wait for
// the recording list, which a backup does not need.
func (a *Archive) Library() (upload.Library, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.lib == nil {
		return nil, ErrUnsupported
	}
	return a.lib, nil
}

// SetLibrary switches storage (nil when it cannot be read) and starts over.
func (a *Archive) SetLibrary(l upload.Library) {
	a.mu.Lock()
	a.lib, a.ready, a.err, a.total, a.used = l, false, "", 0, 0
	a.gen++
	a.settings, a.loaded = nil, false
	a.cameras, a.bytes = map[string][]entry{}, map[string]int64{}
	a.mu.Unlock()
	a.cmu.Lock()
	a.cache, a.cacheSize = map[cacheKey]*cached{}, 0
	a.cmu.Unlock()
	select {
	case a.wake <- struct{}{}:
	default:
	}
}

// KeepLibrary replaces the connection to the same storage.
func (a *Archive) KeepLibrary(l upload.Library) {
	a.mu.Lock()
	a.lib = l
	a.mu.Unlock()
}

// Add records an upload.
func (a *Archive) Add(o upload.Object) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.addLocked([]upload.Object{o})
}

func (a *Archive) addLocked(objs []upload.Object) {
	touched := map[string]bool{}
	for _, o := range objs {
		e := entry{start: o.Start.UnixMilli(), size: o.Size, ref: o.Ref, motion: motionOf(o.Motion, o.Analysed)}
		if !o.End.IsZero() {
			e.end = o.End.UnixMilli()
		}
		l := a.cameras[o.Camera]
		if n := len(l); n > 0 && l[n-1].start >= e.start {
			touched[o.Camera] = true
		}
		a.cameras[o.Camera] = append(l, e)
		a.bytes[o.Camera] += e.size
	}
	for cam := range touched {
		l := a.cameras[cam]
		sort.SliceStable(l, func(i, j int) bool { return l[i].start < l[j].start })
		seen := make(map[string]int, len(l))
		out := l[:0]
		for _, e := range l {
			if i, ok := seen[e.ref]; ok {
				a.bytes[cam] -= e.size
				if out[i].end == 0 {
					out[i].end = e.end
				}
				out[i].motion = max(out[i].motion, e.motion)
				continue
			}
			seen[e.ref] = len(out)
			out = append(out, e)
		}
		a.cameras[cam] = out
	}
}

// endOf works out where entry i ends.
func endOf(l []entry, i int) int64 {
	if l[i].end > l[i].start {
		return l[i].end
	}
	if i+1 < len(l) {
		if next := l[i+1].start; next-l[i].start <= longest.Milliseconds() {
			return next
		}
	}
	return l[i].start + unknownLength.Milliseconds()
}

// Range lists a camera's recordings that overlap [from, to], oldest first.
// Where two nodes recorded the same time, the overlap is listed once.
func (a *Archive) Range(camera string, from, to time.Time) []Recording {
	return a.rangeOf(camera, from, to, false)
}

// RangeNow also lists the recording still being written, up to now, so that
// what has just happened can be played before its file is finished.
func (a *Archive) RangeNow(camera string, from, to time.Time) []Recording {
	return a.rangeOf(camera, from, to, true)
}

func (a *Archive) rangeOf(camera string, from, to time.Time, open bool) []Recording {
	f, t := from.UnixMilli(), to.UnixMilli()
	var all []entry
	a.mu.RLock()
	l := a.cameras[camera]
	i := sort.Search(len(l), func(i int) bool { return l[i].start >= f-reach.Milliseconds() })
	for ; i < len(l) && l[i].start <= t; i++ {
		e := l[i]
		e.end = endOf(l, i)
		all = append(all, e)
	}
	a.mu.RUnlock()
	stored := map[int64]bool{}
	for _, e := range all {
		stored[e.start] = true
	}
	if r := a.ring(camera); r != nil {
		for _, s := range r.Segments() {
			if st := s.Start.UnixMilli(); (open || s.State != "open") && !stored[st] && st <= t {
				end := s.End
				if s.State == "open" {
					end = time.Now()
				}
				e := entry{start: st, end: end.UnixMilli(), size: s.Size, motion: -1}
				if a.motion != nil {
					e.motion = motionOf(a.motion(camera, s.Start, end))
				}
				all = append(all, e)
			}
		}
		sort.SliceStable(all, func(i, j int) bool { return all[i].start < all[j].start })
	}
	var out []Recording
	last := int64(-1 << 62)
	for _, e := range all {
		if e.end < f || e.end <= e.start || e.start < last-e.duration()/2 {
			continue
		}
		last = e.end
		out = append(out, Recording{time.UnixMilli(e.start), time.UnixMilli(e.end), e.size, int(max(e.motion, 0)), e.motion >= 0})
	}
	return out
}

func (e entry) duration() int64 { return e.end - e.start }

// Each calls f for every recording of a camera, oldest first.
func (a *Archive) Each(camera string, f func(Recording)) {
	for _, r := range a.Range(camera, time.UnixMilli(0), time.Now()) {
		f(r)
	}
}

// Read returns the MPEG-TS of the recording that starts at start.
func (a *Archive) Read(ctx context.Context, camera string, start time.Time) ([]byte, error) {
	ms := start.UnixMilli()
	a.mu.RLock()
	lib, l := a.lib, a.cameras[camera]
	i := sort.Search(len(l), func(i int) bool { return l[i].start >= ms })
	found := i < len(l) && l[i].start == ms
	ref, size := "", int64(0)
	if found {
		ref, size = l[i].ref, l[i].size
	}
	a.mu.RUnlock()
	if r := a.ring(camera); r != nil {
		for _, s := range r.Segments() {
			// A file in storage may hold more than the segment it starts with.
			if s.Start.UnixMilli() == ms && (!found || s.Size == size) {
				if seg := r.Segment(s.Seq); seg != nil {
					b, err := io.ReadAll(seg.Reader())
					if s.State == "open" {
						b = b[:len(b)-len(b)%188] // it may end mid packet
					}
					return b, err
				}
			}
		}
	}
	if !found || lib == nil {
		return nil, ErrGone
	}

	key := cacheKey{camera, ms}
	for {
		a.cmu.Lock()
		c := a.cache[key]
		if c == nil {
			c = &cached{ready: make(chan struct{}), used: time.Now()}
			a.cache[key] = c
			a.cmu.Unlock()
			c.data, c.err = fetch(ctx, lib, ref)
			a.keep(key, c)
			close(c.ready)
			return c.data, c.err
		}
		c.used = time.Now()
		a.cmu.Unlock()
		select {
		case <-c.ready:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		if c.err == nil {
			return c.data, nil
		}
		if !errors.Is(c.err, context.Canceled) {
			return nil, c.err
		}
		// The viewer who was fetching it left; fetch it ourselves.
	}
}

func fetch(ctx context.Context, lib upload.Library, ref string) ([]byte, error) {
	body, err := lib.Open(ctx, ref)
	if err != nil {
		return nil, err
	}
	defer body.Close()
	b, err := io.ReadAll(io.LimitReader(body, maxRecording+1))
	if err == nil && len(b) > maxRecording {
		err = errors.New("recording is too large")
	}
	return b, err
}

// keep settles a finished download in the cache and evicts the least recently
// used ones over the limit.
func (a *Archive) keep(key cacheKey, c *cached) {
	a.cmu.Lock()
	defer a.cmu.Unlock()
	if a.cache[key] != c {
		return // the storage changed meanwhile
	}
	if c.err != nil {
		delete(a.cache, key)
		return
	}
	a.cacheSize += int64(len(c.data))
	for a.cacheSize > cacheBytes {
		var oldest cacheKey
		var o *cached
		for k, v := range a.cache {
			if v != c && v.data != nil && (o == nil || v.used.Before(o.used)) {
				oldest, o = k, v
			}
		}
		if o == nil {
			return
		}
		a.cacheSize -= int64(len(o.data))
		delete(a.cache, oldest)
	}
}

// Stats returns a snapshot.
func (a *Archive) Stats() Stats {
	a.mu.RLock()
	defer a.mu.RUnlock()
	s := Stats{Supported: a.lib != nil, Ready: a.ready, Cameras: map[string]Use{}, QuotaTotal: a.total, QuotaUsed: a.used,
		Deleted: a.deleted, DeletedBytes: a.freed, LastError: a.err}
	for cam, l := range a.cameras {
		if len(l) == 0 {
			continue
		}
		s.Recordings += len(l)
		s.Bytes += a.bytes[cam]
		s.Cameras[cam] = Use{len(l), a.bytes[cam], time.UnixMilli(l[0].start)}
	}
	return s
}

// Policy is what the node's configuration says right now.
type Policy struct {
	config.RetentionConfig
	CameraDays map[string]float64
	// Leader is true on the one node of a mesh that deletes.
	Leader bool
	// Shared means other nodes upload too, so the listing must be refreshed.
	Shared bool
}

// Run keeps the index current and applies retention until ctx ends.
func (a *Archive) Run(ctx context.Context, policy func() Policy) {
	const refresh, every = time.Minute, 5 * time.Minute
	a.mu.Lock()
	a.policy = policy
	a.mu.Unlock()
	var listed, swept time.Time
	gen := -1
	retry := 5 * time.Second
	for {
		a.mu.RLock()
		lib, now, ready := a.lib, a.gen, a.ready
		a.mu.RUnlock()
		if now != gen {
			gen, listed, swept, retry = now, time.Time{}, time.Time{}, 5*time.Second
		}
		wait := 10 * time.Second
		if lib != nil {
			p := policy()
			if !ready || p.Shared && time.Since(listed) > refresh {
				began := time.Now()
				from := time.Time{}
				if ready {
					from = listed.Add(-2 * time.Minute)
				}
				if err := a.list(ctx, lib, gen, from); err != nil {
					a.note("list recordings", err)
					wait, retry = retry, min(retry*2, 5*time.Minute)
				} else {
					listed, retry = began, 5*time.Second
					if !ready {
						st := a.Stats()
						a.log.Info("recordings indexed", "recordings", st.Recordings, "size", config.FormatBytes(st.Bytes), "took", time.Since(began).Round(time.Millisecond))
					}
					ready = true
				}
			}
			if ready && time.Since(swept) > every {
				swept = time.Now()
				// Another node may have changed them. Without knowing the
				// settings, delete nothing.
				if err := a.loadSettings(ctx, lib, gen); err != nil {
					a.note("load retention settings", err)
					p.Enabled = false
				} else {
					p = a.effective(p)
				}
				a.sweep(ctx, lib, gen, p)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-a.wake:
		case <-time.After(wait):
		}
	}
}

func (a *Archive) note(what string, err error) {
	msg := redact.String(fmt.Sprintf("%s: %v", what, err))
	a.mu.Lock()
	a.err = msg
	a.mu.Unlock()
	a.log.Warn("archive: " + msg)
}

func (a *Archive) list(ctx context.Context, lib upload.Library, gen int, from time.Time) error {
	var batch []upload.Object
	commit := func() error {
		a.mu.Lock()
		defer a.mu.Unlock()
		if a.gen != gen {
			return errors.New("storage changed")
		}
		a.addLocked(batch)
		batch = nil
		return nil
	}
	// Sorting in every page of 1000 would be slow for a big archive.
	err := lib.List(ctx, from, func(o []upload.Object) error {
		if batch = append(batch, o...); len(batch) >= 20000 {
			return commit()
		}
		return nil
	})
	if err == nil {
		err = commit()
	}
	if err == nil {
		a.mu.Lock()
		a.ready, a.err = true, ""
		a.mu.Unlock()
	}
	return err
}
