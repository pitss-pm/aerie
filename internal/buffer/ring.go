package buffer

import (
	"sync"
	"time"

	"aerie/internal/config"
)

// Ring holds one camera's segments, oldest first.
type Ring struct {
	camera string
	store  *Store

	mu       sync.Mutex
	cfg      config.BufferConfig
	upload   bool
	segs     []*Segment
	open     *Segment
	nextSeq  uint64
	changed  chan struct{}
	lastData time.Time
	stats    RingStats
}

// RingStats are cumulative counters for a camera.
type RingStats struct {
	BytesIn         int64 `json:"bytes_in"`
	SegmentsClosed  int64 `json:"segments_closed"`
	SegmentsDropped int64 `json:"segments_dropped"`
	BytesDropped    int64 `json:"bytes_dropped"`
	SegmentsSent    int64 `json:"segments_uploaded"`
	BytesSent       int64 `json:"bytes_uploaded"`
}

// RingStatus is a snapshot reported by the API.
type RingStatus struct {
	Camera       string    `json:"camera"`
	Segments     int       `json:"segments"`
	MemoryBytes  int64     `json:"memory_bytes"`
	PendingBytes int64     `json:"pending_bytes"`
	PendingCount int       `json:"pending_segments"`
	Oldest       time.Time `json:"oldest,omitzero"`
	Newest       time.Time `json:"newest,omitzero"`
	LastData     time.Time `json:"last_data,omitzero"`
	HotWindow    string    `json:"hot_window"`
	Priority     int       `json:"priority"`
	Upload       bool      `json:"upload"`
	RingStats
}

func newRing(store *Store, camera string, cfg config.BufferConfig, upload bool) *Ring {
	return &Ring{camera: camera, store: store, cfg: cfg, upload: upload, nextSeq: 1, changed: make(chan struct{})}
}

// Camera returns the camera name.
func (r *Ring) Camera() string { return r.camera }

// Priority returns the camera's buffer priority.
func (r *Ring) Priority() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.cfg.Priority
}

// SetConfig updates what this camera keeps in memory.
func (r *Ring) SetConfig(cfg config.BufferConfig, upload bool) {
	r.mu.Lock()
	r.cfg = cfg
	r.upload = upload
	r.mu.Unlock()
	r.Trim(time.Now())
}

func (r *Ring) notifyLocked() {
	close(r.changed)
	r.changed = make(chan struct{})
}

// Cut closes the open segment at t and opens a new one. keyframe tells
// whether the new segment starts with a keyframe.
func (r *Ring) Cut(t time.Time, keyframe bool) {
	r.mu.Lock()
	closed, freed := r.closeOpenLocked(t)
	r.open = &Segment{Camera: r.camera, Seq: r.nextSeq, Start: t, Keyframe: keyframe, ring: r, state: Open}
	r.nextSeq++
	r.segs = append(r.segs, r.open)
	r.notifyLocked()
	dropped := r.enforcePendingLocked()
	r.mu.Unlock()
	r.store.addUsage(-freed - dropped)
	if closed != nil {
		r.store.segmentClosed(closed)
	}
	r.Trim(t)
}

// Mark notes that what is written next can be played from there on its own,
// so that live view need not start at the beginning of a long segment.
func (r *Ring) Mark(t time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.open != nil {
		r.open.mark, r.open.markAt = r.open.size, t
	}
}

// Write appends stream bytes to the open segment.
func (r *Ring) Write(p []byte) (int, error) {
	r.mu.Lock()
	if r.open == nil {
		now := time.Now()
		r.open = &Segment{Camera: r.camera, Seq: r.nextSeq, Start: now, ring: r, state: Open}
		r.nextSeq++
		r.segs = append(r.segs, r.open)
	}
	grew := r.open.appendLocked(p)
	r.stats.BytesIn += int64(len(p))
	r.lastData = time.Now()
	r.notifyLocked()
	r.mu.Unlock()
	if grew > 0 {
		r.store.addUsage(grew)
	}
	return len(p), nil
}

// Close closes the open segment, e.g. when the camera stops.
func (r *Ring) Close(t time.Time) {
	r.mu.Lock()
	closed, freed := r.closeOpenLocked(t)
	r.notifyLocked()
	r.mu.Unlock()
	r.store.addUsage(-freed)
	if closed != nil {
		r.store.segmentClosed(closed)
	}
}

func (r *Ring) closeOpenLocked(t time.Time) (*Segment, int64) {
	s := r.open
	if s == nil {
		return nil, 0
	}
	r.open = nil
	if s.size == 0 {
		r.removeLocked(s)
		return nil, s.mem
	}
	s.end = t
	freed := s.compactLocked()
	r.stats.SegmentsClosed++
	if r.upload {
		s.state = Pending
		return s, freed
	}
	s.state = Retained
	return nil, freed
}

// enforcePendingLocked drops the oldest pending segments of this camera
// above buffer.max_pending. It returns the memory freed.
func (r *Ring) enforcePendingLocked() int64 {
	if r.cfg.MaxPending <= 0 {
		return 0
	}
	var pending int64
	for _, s := range r.segs {
		if s.state == Pending || s.state == Uploading {
			pending += s.size
		}
	}
	var freed int64
	for _, s := range append([]*Segment(nil), r.segs...) {
		if pending <= int64(r.cfg.MaxPending) {
			break
		}
		if s.state == Pending {
			pending -= s.size
			freed += r.dropLocked(s)
		}
	}
	return freed
}

func (r *Ring) dropLocked(s *Segment) int64 {
	if s.state == Pending {
		r.stats.SegmentsDropped++
		r.stats.BytesDropped += s.size
	}
	s.state = Dropped
	r.removeLocked(s)
	return s.mem
}

func (r *Ring) removeLocked(s *Segment) {
	for i, x := range r.segs {
		if x == s {
			r.segs = append(r.segs[:i:i], r.segs[i+1:]...)
			break
		}
	}
	// The segment's chunks stay reachable through any open reader; drop our
	// reference so the GC can free them afterwards.
	s.chunks = nil
}

// Trim frees uploaded and retained segments that fell out of the hot window.
func (r *Ring) Trim(now time.Time) {
	r.mu.Lock()
	cutoff := now.Add(-r.cfg.HotWindow.D())
	var freed int64
	for _, s := range append([]*Segment(nil), r.segs...) {
		if (s.state == Uploaded || s.state == Retained) && !s.end.After(cutoff) {
			freed += s.mem
			s.state = Dropped
			r.removeLocked(s)
		}
	}
	r.mu.Unlock()
	if freed > 0 {
		r.store.addUsage(-freed)
	}
}

// BeginUpload moves a pending segment to uploading. It returns false when
// the segment is no longer pending (evicted, or already being sent).
func (r *Ring) BeginUpload(s *Segment) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if s.state != Pending {
		return false
	}
	s.state = Uploading
	s.attempts++
	return true
}

// EndUpload records the outcome of an upload.
func (r *Ring) EndUpload(s *Segment, ok bool) {
	r.mu.Lock()
	if s.state != Uploading {
		r.mu.Unlock()
		return
	}
	if ok {
		s.state = Uploaded
		r.stats.SegmentsSent++
		r.stats.BytesSent += s.size
	} else {
		s.state = Pending
	}
	r.mu.Unlock()
	if ok {
		r.Trim(time.Now())
	}
}

// Pending reports whether s still waits for upload.
func (r *Ring) Pending(s *Segment) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return s.state == Pending
}

// Empty reports whether the ring holds no data and nothing is in flight.
func (r *Ring) Empty() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.segs) == 0
}

// Unsent reports how many segments still wait for or are in upload.
func (r *Ring) Unsent() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, s := range r.segs {
		if s.state == Pending || s.state == Uploading || (s.state == Open && r.upload) {
			n++
		}
	}
	return n
}

// Segments lists what is in memory.
func (r *Ring) Segments() []Info {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]Info, 0, len(r.segs))
	for _, s := range r.segs {
		out = append(out, s.infoLocked())
	}
	return out
}

// Segment returns the segment with the given sequence number.
func (r *Ring) Segment(seq uint64) *Segment {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.findLocked(seq)
}

func (r *Ring) findLocked(seq uint64) *Segment {
	for _, s := range r.segs {
		if s.Seq == seq {
			return s
		}
	}
	return nil
}

// Status returns a snapshot.
func (r *Ring) Status() RingStatus {
	r.mu.Lock()
	defer r.mu.Unlock()
	st := RingStatus{Camera: r.camera, Segments: len(r.segs), LastData: r.lastData,
		HotWindow: r.cfg.HotWindow.D().String(), Priority: r.cfg.Priority, Upload: r.upload, RingStats: r.stats}
	for _, s := range r.segs {
		st.MemoryBytes += s.mem
		if s.state == Pending || s.state == Uploading {
			st.PendingBytes += s.size
			st.PendingCount++
		}
	}
	if len(r.segs) > 0 {
		st.Oldest = r.segs[0].Start
		st.Newest = r.segs[len(r.segs)-1].Start
	}
	return st
}

// LastData is when the camera last delivered bytes.
func (r *Ring) LastData() time.Time {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.lastData
}

// Fresh reports whether the camera delivered bytes within d of now. What an
// older buffer holds is the past, and must not be shown as live.
func (r *Ring) Fresh(now time.Time, d time.Duration) bool {
	last := r.LastData()
	return !last.IsZero() && now.Sub(last) <= d
}

// Cursor is a position in the ring for live readers.
type Cursor struct {
	Seq uint64
	Off int64
}

// LiveStart returns a cursor at the newest place a player can decode from.
func (r *Ring) LiveStart() (Cursor, bool) {
	c, _, ok := r.LiveStartAt()
	return c, ok
}

// LiveStartAt also tells when the video at the cursor was recorded.
func (r *Ring) LiveStartAt() (Cursor, time.Time, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := len(r.segs) - 1; i >= 0; i-- {
		if s := r.segs[i]; s.mark > 0 {
			return Cursor{Seq: s.Seq, Off: s.mark}, s.markAt, true
		} else if s.Keyframe {
			return Cursor{Seq: s.Seq}, s.Start, true
		}
	}
	if len(r.segs) > 0 {
		s := r.segs[len(r.segs)-1]
		return Cursor{Seq: s.Seq}, s.Start, true
	}
	return Cursor{}, time.Time{}, false
}

// Read returns the bytes after c. When there is nothing new it returns a
// channel that is closed on the next write.
func (r *Ring) Read(c Cursor) (data [][]byte, next Cursor, wait <-chan struct{}) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for {
		s := r.findLocked(c.Seq)
		if s == nil {
			// Evicted under us, or not yet created: continue at the next
			// segment that exists.
			var nxt *Segment
			for _, x := range r.segs {
				if x.Seq > c.Seq {
					nxt = x
					break
				}
			}
			if nxt == nil {
				return nil, c, r.changed
			}
			c = Cursor{Seq: nxt.Seq}
			continue
		}
		if c.Off < s.size {
			data = sliceFrom(s.chunks, c.Off)
			return data, Cursor{Seq: s.Seq, Off: s.size}, nil
		}
		if s.state == Open || s.Seq == r.nextSeq-1 {
			return nil, c, r.changed
		}
		c = Cursor{Seq: s.Seq + 1}
	}
}

func sliceFrom(chunks [][]byte, off int64) [][]byte {
	var out [][]byte
	for _, ch := range chunks {
		if off >= int64(len(ch)) {
			off -= int64(len(ch))
			continue
		}
		out = append(out, ch[off:])
		off = 0
	}
	return out
}
