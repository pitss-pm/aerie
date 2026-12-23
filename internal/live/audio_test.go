package live

import (
	"bytes"
	"fmt"
	"strings"
	"testing"
	"time"

	mp4 "github.com/abema/go-mp4"
	"github.com/bluenviron/mediacommon/v2/pkg/codecs/mpeg4audio"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/mpegts"
)

// A real 640x360 baseline SPS and a PPS, so the fMP4 init can be built.
var (
	testSPS = []byte{
		0x67, 0x42, 0xc0, 0x28, 0xd9, 0x00, 0x78, 0x02,
		0x27, 0xe5, 0x84, 0x00, 0x00, 0x03, 0x00, 0x04,
		0x00, 0x00, 0x03, 0x00, 0xf0, 0x3c, 0x60, 0xc9,
		0x20,
	}
	testPPS = []byte{0x68, 0xce, 0x3c, 0x80}
)

// testAAC is one AAC frame's payload, different for each frame.
func testAAC(i int) []byte { return []byte(fmt.Sprintf("aac-frame-%02d", i)) }

// testRecording builds an MPEG-TS in memory: 30 H.264 frames at 25 fps,
// 3600 ticks apart, starting at 90 kHz, and optionally one AAC frame with
// each of them.
func testRecording(t *testing.T, withAudio bool) []byte {
	t.Helper()
	var buf bytes.Buffer
	video := &mpegts.Track{Codec: &mpegts.CodecH264{}}
	tracks := []*mpegts.Track{video}
	var audio *mpegts.Track
	if withAudio {
		audio = &mpegts.Track{Codec: &mpegts.CodecMPEG4Audio{Config: mpeg4audio.AudioSpecificConfig{
			Type: mpeg4audio.ObjectTypeAACLC, SampleRate: 16000, ChannelConfig: 1, ChannelCount: 1,
		}}}
		tracks = append(tracks, audio)
	}
	w := &mpegts.Writer{W: &buf, Tracks: tracks}
	if err := w.Initialize(); err != nil {
		t.Fatal(err)
	}
	for i := range 30 {
		pts := int64(90000 + i*3600)
		slice := []byte{0x41, 0x9a, byte(i), byte(i >> 8)}
		if i == 0 {
			slice = []byte{0x65, 0x88, 0x84, 0x00} // IDR
		}
		au := [][]byte{slice}
		if i == 0 {
			au = [][]byte{testSPS, testPPS, slice}
		}
		if err := w.WriteH264(video, pts, pts, au); err != nil {
			t.Fatal(err)
		}
		if withAudio {
			if err := w.WriteMPEG4Audio(audio, pts, [][]byte{testAAC(i)}); err != nil {
				t.Fatal(err)
			}
		}
	}
	return buf.Bytes()
}

// initTrackIDs returns the track IDs of an fMP4 init.
func initTrackIDs(t *testing.T, init []byte) []uint32 {
	t.Helper()
	var ids []uint32
	_, err := mp4.ReadBoxStructure(bytes.NewReader(init), func(h *mp4.ReadHandle) (any, error) {
		switch h.BoxInfo.Type {
		case mp4.BoxTypeMoov(), mp4.BoxTypeTrak():
			_, err := h.Expand()
			return nil, err
		case mp4.BoxTypeTkhd():
			box, _, err := h.ReadPayload()
			if err != nil {
				return nil, err
			}
			ids = append(ids, box.(*mp4.Tkhd).TrackID)
		}
		return nil, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return ids
}

// partTrack is one track of a rendered fMP4 part, with its samples' payloads.
type partTrack struct {
	id       uint32
	baseTime uint64
	samples  [][]byte
}

// parsePart reads the tracks of an fMP4 part, taking each sample's payload
// from the part's mdat by the sizes the trun gives.
func parsePart(t *testing.T, part []byte) map[uint32]*partTrack {
	t.Helper()
	tracks := map[uint32]*partTrack{}
	var cur *partTrack
	_, err := mp4.ReadBoxStructure(bytes.NewReader(part), func(h *mp4.ReadHandle) (any, error) {
		switch h.BoxInfo.Type {
		case mp4.BoxTypeMoof(), mp4.BoxTypeTraf():
			_, err := h.Expand()
			return nil, err
		case mp4.BoxTypeTfhd():
			box, _, err := h.ReadPayload()
			if err != nil {
				return nil, err
			}
			cur = &partTrack{id: box.(*mp4.Tfhd).TrackID}
			tracks[cur.id] = cur
		case mp4.BoxTypeTfdt():
			box, _, err := h.ReadPayload()
			if err != nil {
				return nil, err
			}
			cur.baseTime = box.(*mp4.Tfdt).BaseMediaDecodeTimeV1
		case mp4.BoxTypeTrun():
			box, _, err := h.ReadPayload()
			if err != nil {
				return nil, err
			}
			trun := box.(*mp4.Trun)
			at := int(trun.DataOffset)
			for _, e := range trun.Entries {
				cur.samples = append(cur.samples, part[at:at+int(e.SampleSize)])
				at += int(e.SampleSize)
			}
		}
		return nil, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return tracks
}

// TestParseClipWithAudio checks that a recording with sound is read whole: both
// tracks are named and initialised, and a stretch's part carries only the
// sound inside it.
func TestParseClipWithAudio(t *testing.T) {
	c, err := ParseClip(testRecording(t, true))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(c.Codec, "mp4a.40.2") || !strings.HasPrefix(c.Codec, "avc1.") {
		t.Fatalf("codec %q", c.Codec)
	}
	if ids := initTrackIDs(t, c.Init); len(ids) != 2 || ids[0] != 1 || ids[1] != 2 {
		t.Fatalf("init tracks %v, want [1 2]", ids)
	}
	if c.rate != 16000 {
		t.Fatalf("sound rate %d", c.rate)
	}
	if len(c.frames) != 30 || len(c.sounds) != 30 {
		t.Fatalf("read %d frames and %d sounds, want 30 and 30", len(c.frames), len(c.sounds))
	}

	// The first 200 ms hold the first five AAC frames, at one per video frame.
	part, err := c.Part(1200*time.Millisecond, 0, 200*time.Millisecond, 0)
	if err != nil {
		t.Fatal(err)
	}
	tracks := parsePart(t, part)
	audio := tracks[2]
	if audio == nil || len(audio.samples) != 5 {
		t.Fatalf("audio track %+v, want 5 samples", audio)
	}
	for i, s := range audio.samples {
		if want := testAAC(i); !bytes.Equal(s, want) {
			t.Fatalf("audio sample %d = %q, want %q", i, s, want)
		}
	}
	if audio.baseTime != 0 {
		t.Fatalf("audio base time %d, want 0", audio.baseTime)
	}
	if video := tracks[1]; video == nil || len(video.samples) == 0 {
		t.Fatalf("no video samples in the part")
	}

	// A stretch later on only carries its own sound: frames 10 to 14.
	part, err = c.Part(1200*time.Millisecond, 400*time.Millisecond, 600*time.Millisecond, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	audio = parsePart(t, part)[2]
	if audio == nil || len(audio.samples) != 5 {
		t.Fatalf("later audio track %+v, want 5 samples", audio)
	}
	for i, s := range audio.samples {
		if want := testAAC(10 + i); !bytes.Equal(s, want) {
			t.Fatalf("later audio sample %d = %q, want %q", i, s, want)
		}
	}
}

// TestParseClipWithoutAudio checks that a video-only recording still parses
// and plays.
func TestParseClipWithoutAudio(t *testing.T) {
	c, err := ParseClip(testRecording(t, false))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(c.Codec, "mp4a") || c.rate != 0 {
		t.Fatalf("codec %q, rate %d, want no sound", c.Codec, c.rate)
	}
	if ids := initTrackIDs(t, c.Init); len(ids) != 1 || ids[0] != 1 {
		t.Fatalf("init tracks %v, want [1]", ids)
	}
	part, err := c.Part(1200*time.Millisecond, 0, 200*time.Millisecond, 0)
	if err != nil {
		t.Fatal(err)
	}
	tracks := parsePart(t, part)
	if len(tracks) != 1 || tracks[1] == nil {
		t.Fatalf("part tracks %v, want only video", tracks)
	}
}

// TestAudioTrack places waiting sound against the video: only sound before
// the fragment's end, none from before the picture, and the next fragment
// follows on rather than repeating.
func TestAudioTrack(t *testing.T) {
	const rate = 16000
	m := &muxer{audio: &mpeg4audio.AudioSpecificConfig{SampleRate: rate}}
	m.sounds = []sound{
		{pts: 90000, au: []byte("a")},
		{pts: 90000 + 5760, au: []byte("b")},
		{pts: 90000 + 2*5760, au: []byte("c")},
	}
	tr := m.audioTrack(90000, 0, 90000+10000)
	if tr == nil || tr.ID != 2 || len(tr.Samples) != 2 {
		t.Fatalf("track %+v, want 2 samples", tr)
	}
	if tr.BaseTime != 0 {
		t.Fatalf("base time %d, want 0", tr.BaseTime)
	}
	if m.heard != 2*aacSamples {
		t.Fatalf("heard %d, want %d", m.heard, 2*aacSamples)
	}
	if len(m.sounds) != 1 || string(m.sounds[0].au) != "c" {
		t.Fatalf("left %+v, want only c", m.sounds)
	}

	// The next fragment's first sound is within a quarter second of where the
	// last one ended: it is placed right after it, not a few samples back.
	before := m.heard
	m.sounds = []sound{{pts: 0, au: []byte("d")}}
	tr = m.audioTrack(0, uint64(2100*clock/rate), 100000)
	if tr == nil || tr.BaseTime != before {
		t.Fatalf("base time %+v, want %d", tr, before)
	}

	// Sound from before the picture starts is dropped; sound at the end waits
	// for the next fragment.
	m2 := &muxer{audio: &mpeg4audio.AudioSpecificConfig{SampleRate: rate}}
	m2.sounds = []sound{
		{pts: 1000, au: []byte("before")},
		{pts: 50000, au: []byte("in")},
		{pts: 100000, au: []byte("at end")},
	}
	tr = m2.audioTrack(40000, 0, 100000)
	if tr == nil || len(tr.Samples) != 1 || string(tr.Samples[0].Payload) != "in" {
		t.Fatalf("track %+v, want only the sample inside", tr)
	}
	if len(m2.sounds) != 1 || string(m2.sounds[0].au) != "at end" {
		t.Fatalf("left %+v, want only the sample at the end", m2.sounds)
	}
}
