// Package buffer keeps camera video in memory as a ring of MPEG-TS segments.
//
// Nothing in this package touches the filesystem. Every camera has a Ring;
// all rings share a Store that holds them to the memory budget.
package buffer

import (
	"io"
	"sync/atomic"
	"time"
)

// State is where a segment is in its life.
type State int32

const (
	// Open segments are still being written.
	Open State = iota
	// Pending segments wait for upload.
	Pending
	// Uploading segments are being sent to storage.
	Uploading
	// Uploaded segments are in storage and only kept for the hot window.
	Uploaded
	// Retained segments belong to memory-only cameras.
	Retained
	// Dropped segments were evicted before they could be uploaded.
	Dropped
)

func (s State) String() string {
	return [...]string{"open", "pending", "uploading", "uploaded", "retained", "dropped"}[s]
}

// chunkSize is how much memory a segment grows by.
var chunkSize atomic.Int64

func init() { chunkSize.Store(64 << 10) }

// SetChunkSize changes how much memory open segments grow by: small steps
// waste less, large ones cost less work. It applies to new memory.
func SetChunkSize(n int) { chunkSize.Store(int64(min(max(n, 4<<10), 64<<20))) }

// Segment is a piece of one camera's stream, starting at a keyframe when
// the stream allows it. Its bytes are a complete MPEG-TS file.
type Segment struct {
	Camera   string
	Seq      uint64
	Start    time.Time
	Keyframe bool

	ring *Ring
	// Guarded by ring.mu.
	mark     int64 // the newest place to start decoding, 0 = the start
	markAt   time.Time
	end      time.Time
	chunks   [][]byte
	size     int64
	mem      int64
	state    State
	attempts int
}

// Info is a read-only view of a segment.
type Info struct {
	Camera   string    `json:"camera"`
	Seq      uint64    `json:"seq"`
	Start    time.Time `json:"start"`
	End      time.Time `json:"end"`
	Size     int64     `json:"size"`
	State    string    `json:"state"`
	Keyframe bool      `json:"keyframe"`
	Attempts int       `json:"attempts,omitempty"`
}

// Info returns a snapshot of the segment.
func (s *Segment) Info() Info {
	s.ring.mu.Lock()
	defer s.ring.mu.Unlock()
	return s.infoLocked()
}

func (s *Segment) infoLocked() Info {
	return Info{Camera: s.Camera, Seq: s.Seq, Start: s.Start, End: s.end, Size: s.size,
		State: s.state.String(), Keyframe: s.Keyframe, Attempts: s.attempts}
}

// End is when the segment was closed (zero while open).
func (s *Segment) End() time.Time {
	s.ring.mu.Lock()
	defer s.ring.mu.Unlock()
	return s.end
}

// Size is the number of bytes in the segment.
func (s *Segment) Size() int64 {
	s.ring.mu.Lock()
	defer s.ring.mu.Unlock()
	return s.size
}

// Priority is the owning camera's priority.
func (s *Segment) Priority() int { return s.ring.Priority() }

// Reader returns a reader over the bytes written so far. It stays valid
// after the segment is evicted: the memory is freed once the reader is gone.
func (s *Segment) Reader() io.Reader {
	s.ring.mu.Lock()
	chunks := append([][]byte(nil), s.chunks...)
	s.ring.mu.Unlock()
	return &chunkReader{chunks: chunks}
}

// Tail reads from the newest place that can be decoded on its own.
func (s *Segment) Tail() io.Reader {
	s.ring.mu.Lock()
	chunks := sliceFrom(s.chunks, s.mark)
	s.ring.mu.Unlock()
	return &chunkReader{chunks: chunks}
}

func (s *Segment) appendLocked(p []byte) (grew int64) {
	for len(p) > 0 {
		n := len(s.chunks)
		if n == 0 || len(s.chunks[n-1]) == cap(s.chunks[n-1]) {
			step := chunkSize.Load()
			s.chunks = append(s.chunks, make([]byte, 0, step))
			grew += step
			n++
		}
		last := s.chunks[n-1]
		k := min(cap(last)-len(last), len(p))
		s.chunks[n-1] = append(last, p[:k]...)
		p = p[k:]
		s.size += int64(k)
	}
	s.mem += grew
	return grew
}

// compactLocked trims the slack of the last chunk once the segment is
// closed, and returns how much memory that freed.
func (s *Segment) compactLocked() int64 {
	n := len(s.chunks)
	if n == 0 {
		return 0
	}
	last := s.chunks[n-1]
	slack := int64(cap(last) - len(last))
	if slack < 4<<10 {
		return 0
	}
	s.chunks[n-1] = append([]byte(nil), last...)
	s.mem -= slack
	return slack
}

type chunkReader struct {
	chunks [][]byte
}

func (r *chunkReader) Read(p []byte) (int, error) {
	n := 0
	for n < len(p) && len(r.chunks) > 0 {
		k := copy(p[n:], r.chunks[0])
		n += k
		if k == len(r.chunks[0]) {
			r.chunks = r.chunks[1:]
		} else {
			r.chunks[0] = r.chunks[0][k:]
		}
	}
	if n == 0 && len(r.chunks) == 0 {
		return 0, io.EOF
	}
	return n, nil
}

// WriteTo lets io.Copy avoid an intermediate buffer.
func (r *chunkReader) WriteTo(w io.Writer) (int64, error) {
	var total int64
	for len(r.chunks) > 0 {
		n, err := w.Write(r.chunks[0])
		total += int64(n)
		if err != nil {
			r.chunks[0] = r.chunks[0][n:]
			return total, err
		}
		r.chunks = r.chunks[1:]
	}
	return total, nil
}

// Ring returns the ring that owns the segment.
func (s *Segment) Ring() *Ring { return s.ring }
