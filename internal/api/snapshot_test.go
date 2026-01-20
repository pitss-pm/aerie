package api

import (
	"bytes"
	"context"
	"image/jpeg"
	"os/exec"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
)

func TestLastKeyframe(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg not installed")
	}
	ts, err := exec.Command(ffmpeg, "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=1280x960:rate=10",
		"-t", "3", "-c:v", "libx264", "-g", "10", "-f", "mpegts", "pipe:1").Output()
	if err != nil {
		t.Fatal(err)
	}
	// Cut mid packet, as the segment still being written is.
	got, err := lastKeyframe(context.Background(), ffmpeg, bytes.NewReader(ts[:len(ts)-100]))
	if err != nil {
		t.Fatal(err)
	}
	img, err := jpeg.Decode(bytes.NewReader(got))
	if err != nil {
		t.Fatal(err)
	}
	if b := img.Bounds(); b.Dx() != 960 || b.Dy() != 720 {
		t.Fatalf("size %v", b)
	}

	// The newest segment has only just been started.
	ring := buffer.NewStore(func() int64 { return 1 << 30 }, nil).Ring("cam", config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
	if _, err := newestStill(context.Background(), ffmpeg, ring); err == nil {
		t.Fatal("a still from nothing")
	}
	ring.Cut(time.Now().Add(-10*time.Second), true)
	ring.Write(ts)
	ring.Cut(time.Now(), true)
	ring.Write(ts[:188*4])
	if b, err := newestStill(context.Background(), ffmpeg, ring); err != nil || len(b) == 0 {
		t.Fatal("no still right after a cut:", err)
	}
}
