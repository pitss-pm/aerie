package live

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/hwaccel"
)

func writeScript(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
}

func discard() *slog.Logger { return slog.New(slog.DiscardHandler) }

// probeFFmpeg decodes and encodes on cuda, so a GPU can be set up without a
// card.
func probeFFmpeg(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "ffmpeg")
	writeScript(t, path, `for a in "$@"; do
	if [ "$a" = "-hwaccels" ]; then
		echo cuda
		exit 0
	fi
done
cat > /dev/null
case " $* " in
*" rawvideo "*)
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	;;
*)
	printf 'encoded video'
	;;
esac
exit 0
`)
	return path
}

func testRing(t *testing.T) *buffer.Ring {
	t.Helper()
	store := buffer.NewStore(func() int64 { return 1 << 20 }, discard())
	ring := store.Ring("yard", config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
	ring.Cut(time.Now(), true)
	ring.Write([]byte("video bytes"))
	return ring
}

// keepWriting keeps the camera sending so the reader never waits on a ring
// that has gone quiet while a fake ffmpeg ends.
func keepWriting(t *testing.T, ring *buffer.Ring) {
	t.Helper()
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		tick := time.NewTicker(2 * time.Millisecond)
		defer tick.Stop()
		for {
			select {
			case <-stop:
				return
			case <-tick.C:
				ring.Write([]byte("more video"))
			}
		}
	}()
	t.Cleanup(func() { close(stop); <-done })
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// jsmpegArgs is ffmpeg's command line: the CPU one is exactly what it was
// before the graphics card existed.
func TestJSMpegArgs(t *testing.T) {
	const width, height = 641, 481 // odd sizes are rounded down
	cpu := []string{
		"-hide_banner", "-loglevel", "error", "-threads", "2",
		"-fflags", "nobuffer", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", "scale=640:480", "-r", "24",
		"-c:v", "mpeg1video", "-q:v", "8", "-bf", "0", "-f", "mpegts", "pipe:1",
	}
	if got := jsmpegArgs(nil, width, height); !slices.Equal(got, cpu) {
		t.Fatalf("CPU args = %q, want the old command line %q", got, cpu)
	}

	node := "/dev/dri/renderD128"
	tail := []string{
		"-fflags", "nobuffer", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", "hwdownload,format=nv12,scale=640:480", "-r", "24",
		"-c:v", "mpeg1video", "-q:v", "8", "-bf", "0", "-f", "mpegts", "pipe:1",
	}
	for _, c := range []struct {
		name string
		dev  *hwaccel.Device
		want []string
	}{
		{"NVIDIA", &hwaccel.Device{Vendor: hwaccel.NVIDIA},
			[]string{"-hwaccel", "cuda", "-hwaccel_output_format", "cuda"}},
		{"AMD", &hwaccel.Device{Vendor: hwaccel.AMD, Node: node},
			[]string{"-hwaccel", "vaapi", "-hwaccel_device", node, "-hwaccel_output_format", "vaapi"}},
		{"Intel", &hwaccel.Device{Vendor: hwaccel.Intel, Node: node},
			[]string{"-hwaccel", "vaapi", "-hwaccel_device", node, "-hwaccel_output_format", "vaapi"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			head := []string{"-hide_banner", "-loglevel", "error", "-threads", "2"}
			want := append(append(append([]string{}, head...), c.want...), tail...)
			if got := jsmpegArgs(c.dev, width, height); !slices.Equal(got, want) {
				t.Fatalf("args = %q, want %q", got, want)
			}
		})
	}
}

// When the card fails before any picture, the browser still gets the CPU's
// video, and the card is marked as failed for the camera.
func TestJSMpegFallsBackToTheCPU(t *testing.T) {
	old := firstPicture
	firstPicture = 200 * time.Millisecond
	t.Cleanup(func() { firstPicture = old })

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.Set(ctx, hwaccel.NVIDIA)

	run := filepath.Join(t.TempDir(), "ffmpeg")
	writeScript(t, run, `exec 0<&-
case " $* " in
*-hwaccel*)
	echo '[AVHWDeviceContext @ 0x1] Cannot load libcuda.so.1' >&2
	exit 1
	;;
esac
printf 'cpu-bytes'
exit 0
`)

	ring := testRing(t)
	keepWriting(t, ring)

	done := make(chan error, 1)
	up := websocket.Upgrader{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := up.Upgrade(w, r, nil)
		if err != nil {
			done <- err
			return
		}
		defer ws.Close()
		done <- JSMpeg(ctx, ws, ring, run, g, 320, 240)
	}))
	defer srv.Close()

	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, msg, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("no video in the browser: %v", err)
	}
	if string(msg) != "cpu-bytes" {
		t.Fatalf("the browser got %q, want the CPU's bytes", msg)
	}
	waitFor(t, "the card marked failed", func() bool { return len(g.Status().Fallbacks) == 1 })
	conn.Close()
	select {
	case err := <-done:
		// The fake ends after its bytes, which is the end of the video.
		if err != nil && err != io.EOF && ctx.Err() == nil {
			t.Fatalf("JSMpeg: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("JSMpeg did not end")
	}
}
