package node

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/hwaccel"
)

func discard() *slog.Logger { return slog.New(slog.DiscardHandler) }

func writeScript(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
}

// probeFFmpeg decodes and encodes on cuda, so a node can find a card without
// one being there.
func probeFFmpeg(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "probe-ffmpeg")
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

// gpuNode builds a node whose settings and configuration live in dir, with
// extra appended inside the node section.
func gpuNode(t *testing.T, dir, ffmpeg, extra string) *Node {
	t.Helper()
	settings := filepath.Join(dir, "settings.yml")
	configPath := filepath.Join(dir, "config.yml")
	yamlText := "node: {id: n, settings_file: \"" + settings + "\", ffmpeg_path: \"" + ffmpeg + "\"" + extra + "}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n"
	if err := os.WriteFile(configPath, []byte(yamlText), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Parse([]byte(yamlText))
	if err != nil {
		t.Fatal(err)
	}
	cfg.SourcePath = configPath
	if err := cfg.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, discard())
	if err != nil {
		t.Fatal(err)
	}
	return n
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

func TestSetGPU(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	n := gpuNode(t, dir, probeFFmpeg(t), "")

	// An unknown mode is refused, and nothing changes.
	err := n.SetGPU(ctx, "quantum")
	var bad BadSetting
	if !errors.As(err, &bad) {
		t.Fatalf("got %v, want BadSetting", err)
	}
	if mode := n.GPU().Status().Mode; mode != hwaccel.Off {
		t.Fatalf("mode after a refused setting = %q", mode)
	}

	// It is saved, and a configuration reloaded from the same file has it.
	if err := n.SetGPU(ctx, hwaccel.NVIDIA); err != nil {
		t.Fatal(err)
	}
	if mode := n.GPU().Status().Mode; mode != hwaccel.NVIDIA {
		t.Fatalf("mode = %q", mode)
	}
	saved, err := config.ReadSettings(filepath.Join(dir, "settings.yml"))
	if err != nil || saved.GPU != hwaccel.NVIDIA {
		t.Fatalf("saved = %q, %v", saved.GPU, err)
	}
	b, err := os.ReadFile(filepath.Join(dir, "config.yml"))
	if err != nil {
		t.Fatal(err)
	}
	again, err := config.Parse(b)
	if err != nil {
		t.Fatal(err)
	}
	if err := again.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	if again.Node.GPU != hwaccel.NVIDIA {
		t.Fatalf("a reloaded config has gpu %q", again.Node.GPU)
	}

	// A refused mode keeps the one that was there.
	if err := n.SetGPU(ctx, "quantum"); err == nil {
		t.Fatal("an unknown mode was accepted")
	}
	if mode := n.GPU().Status().Mode; mode != hwaccel.NVIDIA {
		t.Fatalf("a refused setting changed the mode to %q", mode)
	}
}

func TestWriteConfigYAMLIncludesTheChosenGPU(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	n := gpuNode(t, dir, probeFFmpeg(t), "")
	if _, err := n.WriteConfigYAML(); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(dir, "config.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "gpu:") {
		t.Fatalf("a gpu key was written though none was chosen:\n%s", b)
	}

	if err := n.SetGPU(ctx, hwaccel.Auto); err != nil {
		t.Fatal(err)
	}
	if _, err := n.WriteConfigYAML(); err != nil {
		t.Fatal(err)
	}
	b, err = os.ReadFile(filepath.Join(dir, "config.yml"))
	if err != nil {
		t.Fatal(err)
	}
	exported, err := config.Parse(b)
	if err != nil {
		t.Fatalf("the written config does not parse: %v", err)
	}
	if exported.Node.GPU != hwaccel.Auto {
		t.Fatalf("the written config has gpu %q, want auto:\n%s", exported.Node.GPU, b)
	}
}

func TestGPUStatusIncludesTheDetector(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"device":"NVIDIA (CUDA)","model":"yolox.onnx","runtime":"ONNX Runtime"}`)
	}))
	n := gpuNode(t, t.TempDir(), probeFFmpeg(t), `, detector: {url: "`+srv.URL+`"}`)

	s := n.GPUStatus(context.Background())
	if s.Detector == nil || s.Detector.Device != "NVIDIA (CUDA)" || s.Detector.Model != "yolox.onnx" || s.Detector.Runtime != "ONNX Runtime" || s.Detector.Error != "" {
		t.Fatalf("detector = %+v", s.Detector)
	}

	srv.Close()
	s = n.GPUStatus(context.Background())
	if s.Detector == nil || s.Detector.Error == "" {
		t.Fatalf("a detector that is down was not reported: %+v", s.Detector)
	}
}

// camRunner starts a camera with the H.264 preset.
func startCam(t *testing.T, g *hwaccel.GPU, ffmpeg string) *camRunner {
	t.Helper()
	store := buffer.NewStore(func() int64 { return 1 << 20 }, discard())
	ring := store.Ring("yard", config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
	cfg := config.CameraConfig{
		URL: "rtsp://x/1", Source: "ffmpeg",
		FFmpeg: config.FFmpegConfig{
			InputArgs:  config.StringOrList{"-f", "mpegts"},
			OutputArgs: config.StringOrList{"preset-record-h264"},
		},
		Segment: config.SegmentConfig{Duration: config.Duration(time.Second), MaxDuration: config.Duration(2 * time.Second)},
	}
	r := &camRunner{name: "yard", cfg: cfg, ring: ring, log: discard(), ffmpeg: ffmpeg, gpu: g}
	r.start(context.Background())
	t.Cleanup(r.stop)
	return r
}

// The card is blamed only when the CPU then gets video: a camera that is
// offline is not the card's fault.
func TestCamRunnerBlamesTheCardOnlyWhenTheCPUFailsToo(t *testing.T) {
	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.Set(ctx, hwaccel.NVIDIA)

	dir := t.TempDir()
	ffmpeg := filepath.Join(dir, "ffmpeg")
	writeScript(t, ffmpeg, `case " $* " in
*h264_nvenc*)
	echo 'nvenc failed' >&2
	exit 1
	;;
esac
printf 'G'
exec sleep 30
`)
	r := startCam(t, g, ffmpeg)
	deadline := time.Now().Add(3 * time.Second)
	for !r.streaming() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !r.streaming() {
		t.Fatalf("not streaming after the CPU took over: %+v", r.runtime())
	}
	waitFor(t, "the card marked failed", func() bool { return len(g.Status().Fallbacks) == 1 })
}

func TestCamRunnerDoesNotBlameTheCardForAnOfflineCamera(t *testing.T) {
	ctx := context.Background()
	g := hwaccel.New(probeFFmpeg(t), discard())
	g.Set(ctx, hwaccel.NVIDIA)

	ffmpeg := filepath.Join(t.TempDir(), "ffmpeg")
	writeScript(t, ffmpeg, `echo 'camera offline' >&2
exit 1
`)
	r := startCam(t, g, ffmpeg)
	waitFor(t, "two attempts", func() bool { return r.runtime().Restarts >= 2 })
	if fb := g.Status().Fallbacks; len(fb) != 0 {
		t.Fatalf("the card was blamed for an offline camera: %+v", fb)
	}
	if cams := g.Status().Cameras; len(cams) != 0 {
		t.Fatalf("cameras = %q", cams)
	}
}
