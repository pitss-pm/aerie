package motion

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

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

// probeFFmpeg is a fake ffmpeg that decodes and encodes on cuda, so a GPU can
// be set up without a card.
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

// runFFmpeg is a fake ffmpeg for the analysis: it records its arguments and
// then runs body.
func runFFmpeg(t *testing.T, body string) (ffmpeg, args string) {
	t.Helper()
	dir := t.TempDir()
	ffmpeg, args = filepath.Join(dir, "ffmpeg"), filepath.Join(dir, "args")
	writeScript(t, ffmpeg, `printf '%s\n' "$*" >> "`+args+`"
`+body)
	return ffmpeg, args
}

func discard() *slog.Logger { return slog.New(slog.DiscardHandler) }

func testConfig() config.MotionConfig {
	return config.MotionConfig{FPS: 5, Width: 16, Height: 8, FrameHeight: 4, Threshold: 30, ContourArea: 10, FrameAlpha: 0.5, LightningThreshold: 0.8}
}

// frames is a shell loop that writes raw pictures of the test size for ever.
const frames = `while :; do dd if=/dev/zero bs=192 count=1 2>/dev/null; done
`

// testRing is a ring with video in it, as a camera that is sending has.
func testRing(t *testing.T) *buffer.Ring {
	t.Helper()
	store := buffer.NewStore(func() int64 { return 1 << 20 }, discard())
	ring := store.Ring("yard", config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
	ring.Cut(time.Now(), true)
	ring.Write([]byte("video bytes"))
	return ring
}

// keepWriting keeps the camera sending, as a real one does, so ffmpeg's stdin
// never has to wait for the ring when the process ends.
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

// startRun analyses the test ring with ffmpeg until the test ends, and returns
// the frames that came through.
func startRun(t *testing.T, log *slog.Logger, g *hwaccel.GPU, ffmpeg string) <-chan struct{} {
	t.Helper()
	ring := testRing(t)
	keepWriting(t, ring)
	tr := NewTracker(log)
	tr.UseGPU(g)
	got := make(chan struct{}, 100)
	tr.OnFrame(func(string, time.Time, []byte, int, int, []Box) {
		select {
		case got <- struct{}{}:
		default:
		}
	})
	cfg := testConfig()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		tr.Run(ctx, cfg, NewDetector(cfg), ring, ffmpeg, time.Now().Add(-time.Minute))
	}()
	t.Cleanup(func() { cancel(); <-done })
	return got
}

// decodeArgs is ffmpeg's command line: the CPU one is exactly what it was
// before the graphics card existed, and a card's filters come in the order
// fps, hwdownload, scale.
func TestDecodeArgs(t *testing.T) {
	cfg := testConfig()
	cpu := []string{
		"-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1",
		"-analyzeduration", "1000000", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", "fps=5,scale=16:8", "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1",
	}
	if got := decodeArgs(cfg, nil); !slices.Equal(got, cpu) {
		t.Fatalf("CPU args = %q, want the old command line %q", got, cpu)
	}

	node := "/dev/dri/renderD128"
	head := []string{"-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1"}
	tail := []string{
		"-analyzeduration", "1000000", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", "fps=5,hwdownload,format=nv12,scale=16:8", "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1",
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
			want := append(append(append([]string{}, head...), c.want...), tail...)
			if got := decodeArgs(cfg, c.dev); !slices.Equal(got, want) {
				t.Fatalf("args = %q, want %q", got, want)
			}
		})
	}
}

// A card that fails the first time is left at once: the camera carries on
// with the CPU without waiting for the backoff.
func TestRunFallsBackAtOnce(t *testing.T) {
	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.Set(ctx, hwaccel.NVIDIA)
	if g.Decoder(ctx, "yard") == nil {
		t.Fatal("the fake card was not set up")
	}

	ffmpeg, args := runFFmpeg(t, `exec 0<&-
case " $* " in
*-hwaccel*)
	echo 'CUDA failed' >&2
	exit 1
	;;
esac
`+frames)
	started := time.Now()
	got := startRun(t, discard(), g, ffmpeg)

	select {
	case <-got:
	case <-time.After(3 * time.Second):
		b, _ := os.ReadFile(args)
		t.Fatalf("no frame came through after the card failed; runs:\n%s\nstatus: %+v", b, g.Status())
	}
	if elapsed := time.Since(started); elapsed > 900*time.Millisecond {
		t.Fatalf("the CPU took %v to start, which is the backoff", elapsed)
	}
	fb := g.Status().Fallbacks
	if len(fb) != 1 || fb[0].Camera != "yard" {
		t.Fatalf("fallbacks = %+v, want the camera", fb)
	}
}

// While the card works the camera is listed on it; turning it off makes the
// next decoder run without it.
func TestRunFollowsTheCardSetting(t *testing.T) {
	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.Set(ctx, hwaccel.NVIDIA)

	ffmpeg, args := runFFmpeg(t, `exec 0<&-
`+frames)
	got := startRun(t, discard(), g, ffmpeg)

	waitFor(t, "a frame on the card", func() bool { return len(got) > 0 })
	waitFor(t, "the camera on the card", func() bool { return slices.Contains(g.Status().Cameras, "yard") })

	g.Set(ctx, hwaccel.Off)
	waitFor(t, "a run without the card", func() bool {
		b, _ := os.ReadFile(args)
		for _, line := range strings.Split(strings.TrimSpace(string(b)), "\n") {
			if line != "" && !strings.Contains(line, "-hwaccel") {
				return true
			}
		}
		return false
	})
}

// A card that stops giving pictures is given up after silence, not waited on.
func TestRunGivesUpOnASilentCard(t *testing.T) {
	old := silence
	silence = 150 * time.Millisecond
	t.Cleanup(func() { silence = old }) // after the run is stopped

	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.Set(ctx, hwaccel.NVIDIA)

	ffmpeg, _ := runFFmpeg(t, `case " $* " in
*-hwaccel*)
	exec cat > /dev/null
	;;
esac
exec 0<&-
`+frames)
	got := startRun(t, discard(), g, ffmpeg)

	select {
	case <-got:
	case <-time.After(3 * time.Second):
		t.Fatal("no frame came after the silent card")
	}
	fb := g.Status().Fallbacks
	if len(fb) != 1 || !strings.Contains(fb[0].Reason, "no picture") {
		t.Fatalf("fallbacks = %+v, want the silence as the reason", fb)
	}
}

// lockedBuffer is a log sink that the test can read while the tracker writes.
type lockedBuffer struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// ffmpeg ending normally is the end of the video, not the card's fault.
func TestRunDoesNotBlameTheCardForTheEndOfTheVideo(t *testing.T) {
	var logs lockedBuffer
	log := slog.New(slog.NewTextHandler(&logs, nil))
	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), log)
	g.Set(ctx, hwaccel.NVIDIA)

	ffmpeg, _ := runFFmpeg(t, `case " $* " in
*-hwaccel*)
	dd if=/dev/zero bs=192 count=1 2>/dev/null
	exit 0
	;;
esac
exit 0
`)
	got := startRun(t, log, g, ffmpeg)

	select {
	case <-got:
	case <-time.After(3 * time.Second):
		t.Fatal("no frame")
	}
	// It went to the ordinary retry, not to the card's fallback.
	waitFor(t, "the ordinary retry", func() bool {
		return strings.Contains(logs.String(), "motion detection stopped; starting again")
	})
	if fb := g.Status().Fallbacks; len(fb) != 0 {
		t.Fatalf("the card was blamed for the end of the video: %+v", fb)
	}
}

// argLines are the command lines ffmpeg was started with so far.
func argLines(t *testing.T, path string) []string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var lines []string
	for _, line := range strings.Split(string(b), "\n") {
		if line != "" {
			lines = append(lines, line)
		}
	}
	return lines
}

// stays checks for d that cond never becomes true. What must not happen has no
// event to wait for, so it is given a while to happen and fails if it does.
func stays(t *testing.T, what string, d time.Duration, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(d)
	for time.Now().Before(deadline) {
		if cond() {
			t.Fatalf("%s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// Another camera's choice is not this camera's business: its decoder goes on
// undisturbed. Its own choice is: the decoder starts again, on the CPU here.
func TestRunKeepsTheDecoderWhenAnotherCamerasChoiceChanges(t *testing.T) {
	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.SetAll(ctx, hwaccel.Off, map[string]string{"yard": hwaccel.NVIDIA})

	ffmpeg, args := runFFmpeg(t, `exec 0<&-
`+frames)
	startRun(t, discard(), g, ffmpeg)
	waitFor(t, "the decoder on the card", func() bool { return len(argLines(t, args)) == 1 })
	if line := argLines(t, args)[0]; !strings.Contains(line, "-hwaccel") {
		t.Fatalf("the first decoder is not on the card: %s", line)
	}

	// door gets a choice; yard keeps its own and must keep running.
	g.SetCameras(ctx, map[string]string{"yard": hwaccel.NVIDIA, "door": hwaccel.AMD})
	stays(t, "yard's decoder was restarted when another camera's choice changed", 250*time.Millisecond,
		func() bool { return len(argLines(t, args)) > 1 })

	// yard's own choice changes: off the card.
	g.SetCameras(ctx, map[string]string{"yard": hwaccel.Off, "door": hwaccel.AMD})
	waitFor(t, "a run without the card", func() bool {
		lines := argLines(t, args)
		return len(lines) == 2 && !strings.Contains(lines[1], "-hwaccel")
	})
}

// A camera's own choice takes its decoder onto the card, and off it again.
func TestRunRestartsTheDecoderWhenItsOwnChoiceChanges(t *testing.T) {
	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.SetAll(ctx, hwaccel.Off, nil)

	ffmpeg, args := runFFmpeg(t, `exec 0<&-
`+frames)
	startRun(t, discard(), g, ffmpeg)
	waitFor(t, "the first decoder", func() bool { return len(argLines(t, args)) == 1 })
	if line := argLines(t, args)[0]; strings.Contains(line, "-hwaccel") {
		t.Fatalf("the first decoder is on a card though it was off: %s", line)
	}

	g.SetCameras(ctx, map[string]string{"yard": hwaccel.NVIDIA})
	waitFor(t, "a run on the card", func() bool {
		lines := argLines(t, args)
		return len(lines) == 2 && strings.Contains(lines[1], "-hwaccel")
	})

	g.SetCameras(ctx, map[string]string{"yard": hwaccel.Off})
	waitFor(t, "a run off the card again", func() bool {
		lines := argLines(t, args)
		return len(lines) == 3 && !strings.Contains(lines[2], "-hwaccel")
	})
}

// Run can start before the card is first tried. The Set that follows closes the
// Changed channel Run is watching; that must restart the loop, not cancel the
// decoder that is just starting and send it to the backoff.
func TestRunStartsWhileTheCardIsTried(t *testing.T) {
	ctx := context.Background()
	ffmpeg, _ := runFFmpeg(t, `exec 0<&-
`+frames)
	for i := 0; i < 10; i++ {
		t.Run(fmt.Sprintf("round %d", i), func(t *testing.T) {
			var logs lockedBuffer
			log := slog.New(slog.NewTextHandler(&logs, nil))
			g := hwaccel.New(probeFFmpeg(t), log) // not Set yet: Decoder waits
			got := startRun(t, log, g, ffmpeg)
			time.Sleep(50 * time.Millisecond) // let Run reach Decoder
			g.Set(ctx, hwaccel.NVIDIA)        // closes the Changed that Run holds

			// Either frames flow, or the just-started decoder was cancelled.
			deadline := time.Now().Add(3 * time.Second)
			for len(got) == 0 && !strings.Contains(logs.String(), "motion detection stopped") {
				if time.Now().After(deadline) {
					t.Fatalf("no frame came through after the first Set; status: %+v", g.Status())
				}
				time.Sleep(10 * time.Millisecond)
			}
			if s := logs.String(); strings.Contains(s, "motion detection stopped") {
				t.Fatalf("the decoder that was starting was stopped by the first Set:\n%s", s)
			}
			waitFor(t, "the camera on the card", func() bool {
				return slices.Contains(g.Status().Cameras, "yard")
			})
		})
	}
}
