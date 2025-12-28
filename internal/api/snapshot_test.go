package api

import (
	"bytes"
	"context"
	"image/jpeg"
	"os/exec"
	"testing"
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
}
