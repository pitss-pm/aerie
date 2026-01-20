// Package tsseg cuts an MPEG-TS byte stream into segments that each start
// with PAT/PMT and, when the stream allows it, a keyframe, so every segment
// is a file that plays on its own.
package tsseg

import (
	"sync/atomic"
	"time"
)

// PacketSize is the MPEG-TS packet size.
const PacketSize = 188

const (
	// markEvery is how often a place to start from is noted in a segment.
	markEvery = 5 * time.Second
	// maxBytes ends a segment whatever its length, so that a long one of a
	// fast camera can still be read back whole.
	maxBytes = 256 << 20
)

// marker is a Sink that remembers places where playback can start.
type marker interface{ Mark(t time.Time) }

// Sink receives the segmented stream.
type Sink interface {
	// Cut starts a new segment at t.
	Cut(t time.Time, keyframe bool)
	Write(p []byte) (int, error)
}

// Segmenter is an io.Writer for a TS stream.
type Segmenter struct {
	sink   Sink
	now    func() time.Time
	dur    time.Duration
	maxDur time.Duration

	pkt  [PacketSize]byte
	fill int

	pmtPID    int
	videoPID  int
	videoType byte
	pat       [][]byte
	pmt       [][]byte

	started   bool
	firstSeen time.Time
	segStart  time.Time
	lastMark  time.Time
	segBytes  int64
	forceCut  bool
	packets   int64
	keyframes int64
	resyncs   int64
	frames    atomic.Int64
}

// New makes a segmenter that cuts at the first keyframe after dur, or at the
// first frame after maxDur when keyframes are rarer than that.
func New(sink Sink, dur, maxDur time.Duration) *Segmenter {
	return &Segmenter{sink: sink, now: time.Now, dur: dur, maxDur: maxDur, pmtPID: -1, videoPID: -1}
}

// SetClock replaces time.Now (tests).
func (s *Segmenter) SetClock(now func() time.Time) { s.now = now }

// Reset forgets the stream state, e.g. after the source reconnects. The next
// keyframe starts a new segment.
func (s *Segmenter) Reset() {
	s.fill = 0
	s.pmtPID, s.videoPID, s.videoType = -1, -1, 0
	s.pat, s.pmt = nil, nil
	s.started = false
	s.firstSeen = time.Time{}
}

// Stats reports counters.
func (s *Segmenter) Stats() (packets, keyframes, resyncs int64) {
	return s.packets, s.keyframes, s.resyncs
}

// Frames counts the video frames seen. It is safe to call at any time.
func (s *Segmenter) Frames() int64 { return s.frames.Load() }

// Write consumes stream bytes in any chunking.
func (s *Segmenter) Write(p []byte) (int, error) {
	n := len(p)
	for len(p) > 0 {
		if s.fill == 0 {
			// Find a sync byte.
			i := 0
			for i < len(p) && p[i] != 0x47 {
				i++
			}
			if i > 0 {
				s.resyncs++
				p = p[i:]
				continue
			}
			// Fast path: whole packets straight from p.
			if len(p) >= PacketSize && (len(p) == PacketSize || p[PacketSize] == 0x47) {
				s.handle(p[:PacketSize])
				p = p[PacketSize:]
				continue
			}
		}
		k := copy(s.pkt[s.fill:], p)
		s.fill += k
		p = p[k:]
		if s.fill == PacketSize {
			s.fill = 0
			s.handle(s.pkt[:])
		}
	}
	return n, nil
}

func (s *Segmenter) handle(pkt []byte) {
	s.packets++
	pid := int(pkt[1]&0x1f)<<8 | int(pkt[2])
	pusi := pkt[1]&0x40 != 0
	afc := (pkt[3] >> 4) & 0x3
	off := 4
	rai := false
	if afc&0x2 != 0 {
		l := int(pkt[4])
		if l > 0 {
			rai = pkt[5]&0x40 != 0
		}
		off = 5 + l
	}
	var payload []byte
	if afc&0x1 != 0 && off < PacketSize {
		payload = pkt[off:]
	}

	now := s.now()
	if s.firstSeen.IsZero() {
		s.firstSeen = now
	}

	switch {
	case pid == 0:
		s.pat = cacheTable(s.pat, pkt, pusi)
		if pusi {
			s.parsePAT(payload)
		}
	case pid == s.pmtPID:
		s.pmt = cacheTable(s.pmt, pkt, pusi)
		if pusi {
			s.parsePMT(payload)
		}
	}
	isTable := pid == 0 || pid == s.pmtPID

	keyframe := false
	frameStart := false
	if pid == s.videoPID && pusi {
		frameStart = true
		s.frames.Add(1)
		keyframe = rai || s.payloadHasKeyframe(payload)
		if keyframe {
			s.keyframes++
		}
	}

	if !s.started {
		switch {
		case keyframe:
		case s.pmt != nil && s.videoPID < 0 && pusi && !isTable:
			// Audio-only or data stream: no keyframes to wait for.
		case now.Sub(s.firstSeen) >= s.maxDur && frameStart:
			// No keyframe in sight; record anyway rather than lose video.
		default:
			return
		}
		s.startSegment(now, keyframe, isTable)
		s.sink.Write(pkt)
		return
	}

	elapsed := now.Sub(s.segStart)
	switch {
	case keyframe && (elapsed >= s.dur || s.segBytes >= maxBytes):
		s.startSegment(now, true, isTable)
	case keyframe && now.Sub(s.lastMark) >= markEvery && s.pmt != nil:
		if m, ok := s.sink.(marker); ok {
			// Repeat the tables, so what follows plays on its own.
			m.Mark(now)
			s.lastMark = now
			s.writeTables()
		}
	case elapsed >= s.maxDur || s.segBytes >= maxBytes+maxBytes/8:
		s.forceCut = true
	}
	if s.forceCut && (frameStart || (s.videoPID < 0 && pusi && !isTable)) {
		s.forceCut = false
		s.startSegment(now, keyframe, isTable)
	}
	s.segBytes += PacketSize
	s.sink.Write(pkt)
}

func (s *Segmenter) startSegment(now time.Time, keyframe, isTable bool) {
	s.started = true
	s.segStart, s.lastMark, s.segBytes = now, now, 0
	s.sink.Cut(now, keyframe)
	if isTable {
		return
	}
	s.writeTables()
}

func (s *Segmenter) writeTables() {
	for _, p := range s.pat {
		s.sink.Write(p)
	}
	for _, p := range s.pmt {
		s.sink.Write(p)
	}
}

func cacheTable(cache [][]byte, pkt []byte, pusi bool) [][]byte {
	if pusi {
		cache = cache[:0]
	} else if len(cache) == 0 || len(cache) >= 4 {
		return cache
	}
	return append(cache, append([]byte(nil), pkt...))
}

// section returns the PSI section in a payload that starts a section.
func section(payload []byte) []byte {
	if len(payload) < 1 {
		return nil
	}
	ptr := int(payload[0])
	if 1+ptr >= len(payload) {
		return nil
	}
	sec := payload[1+ptr:]
	if len(sec) < 3 {
		return nil
	}
	l := int(sec[1]&0x0f)<<8 | int(sec[2])
	if 3+l > len(sec) {
		// Multi-packet section: use what we have.
		return sec
	}
	return sec[:3+l]
}

func (s *Segmenter) parsePAT(payload []byte) {
	sec := section(payload)
	if len(sec) < 12 || sec[0] != 0x00 {
		return
	}
	end := len(sec) - 4 // CRC
	for i := 8; i+4 <= end; i += 4 {
		prog := int(sec[i])<<8 | int(sec[i+1])
		pid := int(sec[i+2]&0x1f)<<8 | int(sec[i+3])
		if prog != 0 {
			s.pmtPID = pid
			return
		}
	}
}

func (s *Segmenter) parsePMT(payload []byte) {
	sec := section(payload)
	if len(sec) < 16 || sec[0] != 0x02 {
		return
	}
	infoLen := int(sec[10]&0x0f)<<8 | int(sec[11])
	i := 12 + infoLen
	end := len(sec) - 4
	for i+5 <= end {
		st := sec[i]
		pid := int(sec[i+1]&0x1f)<<8 | int(sec[i+2])
		esLen := int(sec[i+3]&0x0f)<<8 | int(sec[i+4])
		if isVideo(st) {
			s.videoPID = pid
			s.videoType = st
			return
		}
		i += 5 + esLen
	}
}

func isVideo(streamType byte) bool {
	switch streamType {
	case 0x01, 0x02, 0x10, 0x1b, 0x24, 0x33:
		return true
	}
	return false
}

// payloadHasKeyframe scans the start of a PES packet for a NAL unit that
// begins a random access point, for muxers that do not set the
// random_access_indicator.
func (s *Segmenter) payloadHasKeyframe(payload []byte) bool {
	if len(payload) < 9 || payload[0] != 0 || payload[1] != 0 || payload[2] != 1 {
		return false
	}
	hdr := 9 + int(payload[8])
	if hdr > len(payload) {
		return false
	}
	es := payload[hdr:]
	for i := 0; i+3 < len(es); i++ {
		if es[i] != 0 || es[i+1] != 0 || es[i+2] != 1 {
			continue
		}
		b := es[i+3]
		switch s.videoType {
		case 0x1b: // H.264: IDR or SPS
			if t := b & 0x1f; t == 5 || t == 7 {
				return true
			}
		case 0x24: // H.265: IRAP pictures or VPS/SPS
			if t := (b >> 1) & 0x3f; (t >= 16 && t <= 21) || t == 32 || t == 33 {
				return true
			}
		case 0x01, 0x02: // MPEG-1/2 sequence header
			if b == 0xb3 {
				return true
			}
		case 0x10: // MPEG-4 part 2 VOS / VOL
			if b == 0xb0 || b == 0xb3 {
				return true
			}
		}
	}
	return false
}
