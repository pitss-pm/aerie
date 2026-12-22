package live

import (
	"bytes"
	"errors"
	"time"

	"github.com/bluenviron/mediacommon/v2/pkg/formats/fmp4"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/fmp4/seekablebuffer"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/mpegts"
)

// Clip is a finished recording, ready to be played as fragmented MP4.
type Clip struct {
	Codec  string
	Init   []byte
	frames []frame
	sounds []sound
	rate   int // of the sound; 0 without
}

// Size estimates the memory this clip holds, for bounding caches.
func (c *Clip) Size() int64 {
	n := int64(len(c.Init) + len(c.Codec) + 96*len(c.frames))
	for _, s := range c.sounds {
		n += int64(len(s.au)) + 32
	}
	for _, f := range c.frames {
		if f.sample != nil {
			n += int64(len(f.sample.Payload))
		}
	}
	return n
}

// ParseClip reads a whole MPEG-TS recording.
func ParseClip(ts []byte) (*Clip, error) {
	r := &mpegts.Reader{R: bytes.NewReader(ts)}
	if err := r.Initialize(); err != nil {
		return nil, err
	}
	m := &muxer{}
	c := &Clip{}
	add := func(hevc bool) func(pts, dts int64, au [][]byte) error {
		return func(pts, dts int64, au [][]byte) error {
			s, err := m.sample(pts, dts, au, hevc)
			if err != nil || s == nil || s.IsNonSyncSample && len(c.frames) == 0 {
				return err
			}
			c.frames = append(c.frames, frame{dts, s})
			return nil
		}
	}
	found := false
	for _, t := range r.Tracks() {
		if a, ok := t.Codec.(*mpegts.CodecMPEG4Audio); ok {
			m.audio = &a.Config
			r.OnDataMPEG4Audio(t, func(pts int64, aus [][]byte) error {
				for i, au := range aus {
					c.sounds = append(c.sounds, sound{pts + int64(i)*aacSamples*clock/int64(m.audio.SampleRate), append([]byte(nil), au...)})
				}
				return nil
			})
		}
	}
	for _, t := range r.Tracks() {
		switch t.Codec.(type) {
		case *mpegts.CodecH264:
			r.OnDataH264(t, add(false))
		case *mpegts.CodecH265:
			r.OnDataH265(t, add(true))
		default:
			continue
		}
		found = true
		break
	}
	if !found {
		return nil, errors.New("recording has neither H.264 nor H.265 video")
	}
	for r.Read() == nil { // a damaged tail still leaves the frames before it
	}
	if len(c.frames) == 0 {
		return nil, errors.New("recording has no complete frame")
	}
	var err error
	if m.audio != nil {
		c.rate = m.audio.SampleRate
	}
	c.Codec, c.Init, err = m.init()
	return c, err
}

// timeline returns where each frame begins and ends on the [0, total]
// timeline of the recording, in clock ticks. Frames are stretched to fill
// total exactly, so consecutive recordings join without gaps or overlaps.
func (c *Clip) timeline(total time.Duration) (begin, end []int64, at func(int64) int64) {
	tick := func(d time.Duration) int64 { return int64(d) * clock / int64(time.Second) }
	n := len(c.frames)
	raw := make([]int64, n)
	var sum int64
	for i := range raw {
		d := int64(0)
		if i+1 < n {
			d = c.frames[i+1].dts - c.frames[i].dts
		} else if n > 1 {
			d = sum / int64(n-1)
		}
		if d <= 0 || d > 10*clock {
			d = clock / 25
		}
		raw[i] = d
		sum += d
	}
	length := tick(total)
	// Positions are computed from the running sum so rounding never adds up.
	at = func(s int64) int64 { return s * length / max(sum, 1) }
	begin, end = make([]int64, n), make([]int64, n)
	var run int64
	for i := range raw {
		begin[i] = at(run)
		run += raw[i]
		end[i] = at(run)
	}
	return begin, end, at
}

// Keyframes returns where the recording's keyframes begin, on the [0, total]
// timeline. A player can only start decoding at one of them.
func (c *Clip) Keyframes(total time.Duration) []time.Duration {
	begin, _, _ := c.timeline(total)
	var out []time.Duration
	for i, f := range c.frames {
		if !f.sample.IsNonSyncSample {
			out = append(out, time.Duration(begin[i])*time.Second/clock)
		}
	}
	return out
}

// Part renders the stretch [in, out) of the recording, which lasted total, to
// play at base on the playlist's timeline.
func (c *Clip) Part(total, in, out, base time.Duration) ([]byte, error) {
	tick := func(d time.Duration) int64 { return int64(d) * clock / int64(time.Second) }
	from, to := tick(in), min(tick(out), tick(total))
	begin, end, at := c.timeline(total)

	track := &fmp4.PartTrack{ID: 1, BaseTime: uint64(tick(base))}
	for i, f := range c.frames {
		b, e := begin[i], min(end[i], to)
		if b >= to {
			break
		}
		// The cut is given in milliseconds, so it can be a few ticks before
		// the keyframe it names: allow that, or the frames before it would be
		// kept with no time and pile up on one timestamp.
		if !f.sample.IsNonSyncSample && b <= from+clock/100 {
			track.Samples = track.Samples[:0] // decoding can start here
		}
		// Frames before the cut are needed to decode it, but flash past.
		d := max(e-max(b, from), 1)
		s := *f.sample
		s.Duration = uint32(d)
		track.Samples = append(track.Samples, &s)
	}
	if len(track.Samples) == 0 {
		return nil, errors.New("nothing to play in this stretch")
	}
	var buf seekablebuffer.Buffer
	part := fmp4.Part{SequenceNumber: uint32(base.Milliseconds()), Tracks: []*fmp4.PartTrack{track}}
	if a := c.soundPart(at, from, to, tick(base)); a != nil {
		part.Tracks = append(part.Tracks, a)
	}
	if err := part.Marshal(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// soundPart is the sound of [from, to), at placing times of the recording on
// its timeline as for the picture.
func (c *Clip) soundPart(at func(int64) int64, from, to, base int64) *fmp4.PartTrack {
	if c.rate == 0 {
		return nil
	}
	t := &fmp4.PartTrack{ID: 2}
	for _, s := range c.sounds {
		p := at(s.pts - c.frames[0].dts)
		if p < from || p >= to {
			continue
		}
		if len(t.Samples) == 0 {
			t.BaseTime = uint64((base + p - from) * int64(c.rate) / clock)
		}
		t.Samples = append(t.Samples, &fmp4.Sample{Duration: aacSamples, Payload: s.au})
	}
	if len(t.Samples) == 0 {
		return nil
	}
	return t
}
