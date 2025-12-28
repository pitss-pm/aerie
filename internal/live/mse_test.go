package live

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"strings"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/tsseg"
)

func TestMux(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	for _, c := range []struct{ enc, codec, tag string }{{"libx264", "avc1.", "avc1"}, {"libx265", "hvc1.1.6.L", "hvc1"}} {
		t.Run(c.enc, func(t *testing.T) {
			ts, err := exec.Command("ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25",
				"-t", "4", "-c:v", c.enc, "-preset", "ultrafast", "-g", "25", "-pix_fmt", "yuv420p", "-f", "mpegts", "pipe:1").Output()
			if err != nil {
				t.Skip("encoder missing: ", err)
			}
			ring := buffer.NewStore(func() int64 { return 1 << 30 }, nil).Ring("cam",
				config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
			seg := tsseg.New(ring, 10*time.Second, 30*time.Second)
			seg.Write(ts)
			if n := seg.Frames(); n != 100 {
				t.Fatalf("segmenter counted %d frames", n)
			}

			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			var codec string
			var out bytes.Buffer
			caughtUp := errors.New("caught up")
			parts := 0
			go func() { // more video once the viewer is live
				time.Sleep(500 * time.Millisecond)
				seg.Write(ts)
			}()
			err = Mux(ctx, ring, func(s string) error { codec = s; return nil }, func(b []byte) error {
				out.Write(b)
				if parts++; parts > 60 {
					return caughtUp
				}
				return nil
			})
			if !errors.Is(err, caughtUp) {
				t.Fatal(err)
			}
			if !strings.HasPrefix(codec, c.codec) {
				t.Fatalf("codec %q", codec)
			}
			probe := exec.Command("ffprobe", "-v", "error", "-count_frames", "-show_entries",
				"stream=codec_tag_string,width,nb_read_frames", "-of", "csv=p=0", "-")
			probe.Stdin = &out
			got, err := probe.CombinedOutput()
			if err != nil || !strings.HasPrefix(string(got), c.tag+",640,") {
				t.Fatalf("ffprobe: %s %v", got, err)
			}
			t.Logf("%s %s", codec, got)
		})
	}
}
