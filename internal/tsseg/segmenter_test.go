package tsseg

import (
	"bytes"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"
)

type seg struct {
	start    time.Time
	keyframe bool
	data     bytes.Buffer
}

type recorder struct{ segs []*seg }

func (r *recorder) Cut(t time.Time, k bool) { r.segs = append(r.segs, &seg{start: t, keyframe: k}) }
func (r *recorder) Write(p []byte) (int, error) {
	if len(r.segs) == 0 {
		panic("write before cut")
	}
	return r.segs[len(r.segs)-1].data.Write(p)
}

// makeTS encodes a synthetic clip with ffmpeg: 25 fps, a keyframe every gop
// frames.
func makeTS(t *testing.T, seconds, gop int, codec string, extra ...string) []byte {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i",
		"testsrc=size=320x240:rate=25", "-t", itoa(seconds), "-c:v", codec, "-g", itoa(gop),
		"-keyint_min", itoa(gop), "-sc_threshold", "0", "-bf", "0"}
	args = append(args, extra...)
	args = append(args, "-f", "mpegts", "pipe:1")
	out, err := exec.Command("ffmpeg", args...).Output()
	if err != nil {
		t.Fatalf("ffmpeg: %v", err)
	}
	return out
}

func itoa(i int) string { return strconv.Itoa(i) }

// feed writes data in odd sized chunks with a clock that advances 40ms per
// video frame, as a 25 fps camera would.
func feed(s *Segmenter, data []byte) {
	clock := time.Unix(1700000000, 0)
	s.SetClock(func() time.Time { return clock })
	for i := 0; i < len(data); i += PacketSize {
		pkt := data[i:min(i+PacketSize, len(data))]
		pid := int(pkt[1]&0x1f)<<8 | int(pkt[2])
		if pid == s.videoPID && pkt[1]&0x40 != 0 {
			clock = clock.Add(40 * time.Millisecond)
		}
		// Split the packet to exercise reassembly.
		h := len(pkt) / 3
		s.Write(pkt[:h])
		s.Write(pkt[h:])
	}
}

func probe(t *testing.T, data []byte) (frames int, firstKey bool) {
	t.Helper()
	cmd := exec.Command("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
		"frame=key_frame", "-of", "csv=p=0", "-i", "pipe:0")
	cmd.Stdin = bytes.NewReader(data)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("ffprobe: %v", err)
	}
	lines := strings.Fields(strings.TrimSpace(string(out)))
	return len(lines), len(lines) > 0 && strings.HasPrefix(lines[0], "1")
}

func TestSegmentsStartOnKeyframes(t *testing.T) {
	for _, codec := range []string{"libx264", "libx265"} {
		t.Run(codec, func(t *testing.T) {
			extra := []string{}
			if codec == "libx265" {
				extra = []string{"-x265-params", "log-level=error"}
			}
			data := makeTS(t, 10, 25, codec, extra...)
			rec := &recorder{}
			s := New(rec, 2*time.Second, 6*time.Second)
			feed(s, data)
			if len(rec.segs) != 5 {
				t.Fatalf("got %d segments, want 5", len(rec.segs))
			}
			total := 0
			for i, sg := range rec.segs {
				if !sg.keyframe {
					t.Errorf("segment %d does not start with a keyframe", i)
				}
				if sg.data.Len()%PacketSize != 0 {
					t.Errorf("segment %d is not packet aligned", i)
				}
				frames, key := probe(t, sg.data.Bytes())
				if !key {
					t.Errorf("segment %d: first decoded frame is not a keyframe", i)
				}
				total += frames
			}
			if total != 250 {
				t.Errorf("decoded %d frames across segments, want 250", total)
			}
		})
	}
}

func TestForcedCutWithoutKeyframes(t *testing.T) {
	// One keyframe at the start, then 10s of P frames: max_duration forces cuts.
	data := makeTS(t, 10, 1000, "libx264")
	rec := &recorder{}
	s := New(rec, 2*time.Second, 3*time.Second)
	feed(s, data)
	if len(rec.segs) < 3 {
		t.Fatalf("got %d segments, want forced cuts", len(rec.segs))
	}
	if !rec.segs[0].keyframe || rec.segs[1].keyframe {
		t.Fatalf("keyframe flags wrong: %v %v", rec.segs[0].keyframe, rec.segs[1].keyframe)
	}
}

func TestResync(t *testing.T) {
	data := makeTS(t, 4, 25, "libx264")
	rec := &recorder{}
	s := New(rec, 2*time.Second, 6*time.Second)
	s.Write([]byte{1, 2, 3, 4, 5}) // garbage before the first sync byte
	feed(s, data)
	if _, _, resyncs := s.Stats(); resyncs == 0 {
		t.Fatal("no resync counted")
	}
	if len(rec.segs) != 2 {
		t.Fatalf("got %d segments", len(rec.segs))
	}
}
