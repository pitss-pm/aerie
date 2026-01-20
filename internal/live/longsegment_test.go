package live

import (
	"bytes"
	"context"
	"io"
	"os/exec"
	"strings"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/tsseg"
)

// Live view of a long segment must not have to start at its beginning.
func TestStartInTheMiddleOfALongSegment(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg not installed")
	}
	ts, err := exec.Command(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=10", "-t", "30",
		"-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-bf", "0", "-f", "mpegts", "pipe:1").Output()
	if err != nil {
		t.Fatal(err)
	}
	ring := buffer.NewStore(func() int64 { return 1 << 30 }, nil).Ring("cam", config.BufferConfig{HotWindow: config.Duration(time.Hour)}, false)
	seg := tsseg.New(ring, time.Hour, 2*time.Hour)
	at := time.Now().Add(-time.Minute)
	fed := 0
	seg.SetClock(func() time.Time { // the bytes span 30 seconds
		return at.Add(time.Duration(fed) * 30 * time.Second / time.Duration(len(ts)))
	})
	for ; fed < len(ts); fed += 188 {
		seg.Write(ts[fed : fed+188])
	}
	cur, when, ok := ring.LiveStartAt()
	if !ok || len(ring.Segments()) != 1 || cur.Off == 0 || when.Sub(at) < 20*time.Second {
		t.Fatalf("cursor %+v at %v, %d segments", cur, when.Sub(at), len(ring.Segments()))
	}
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	tail, _ := io.ReadAll(NewReaderAt(ctx, ring, cur))
	cmd := exec.Command(ffmpeg, "-v", "error", "-f", "mpegts", "-i", "pipe:0", "-f", "null", "-")
	cmd.Stdin = bytes.NewReader(tail)
	if out, err := cmd.CombinedOutput(); err != nil || strings.TrimSpace(string(out)) != "" || len(tail) > len(ts)/2 {
		t.Fatalf("%d of %d bytes: %v %s", len(tail), len(ts), err, out)
	}
}
