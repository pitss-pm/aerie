package node

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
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
	return gpuNodePool(t, dir, ffmpeg, extra, "pool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n")
}

// gpuNodePool is gpuNode with the pool section given in full.
func gpuNodePool(t *testing.T, dir, ffmpeg, extra, pool string) *Node {
	t.Helper()
	settings := filepath.Join(dir, "settings.yml")
	configPath := filepath.Join(dir, "config.yml")
	yamlText := "node: {id: n, settings_file: \"" + settings + "\", ffmpeg_path: \"" + ffmpeg + "\"" + extra + "}\n" + pool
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
	err := n.SetGPU(ctx, "quantum", nil)
	var bad BadSetting
	if !errors.As(err, &bad) {
		t.Fatalf("got %v, want BadSetting", err)
	}
	if mode := n.GPU().Status().Mode; mode != hwaccel.Off {
		t.Fatalf("mode after a refused setting = %q", mode)
	}

	// It is saved, and a configuration reloaded from the same file has it.
	if err := n.SetGPU(ctx, hwaccel.NVIDIA, nil); err != nil {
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
	if err := n.SetGPU(ctx, "quantum", nil); err == nil {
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

	if err := n.SetGPU(ctx, hwaccel.Auto, nil); err != nil {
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

// The default and the cameras' choices are kept in the settings file, and a
// reload has them. An empty choice goes back to the default, even when the
// configuration file gave the camera one.
func TestSetGPUChoicesAreSavedAndReloaded(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	n := gpuNodePool(t, dir, probeFFmpeg(t), "",
		"pool: {cameras: {yard: {url: \"rtsp://x/1\", gpu: amd}}}\n")

	if err := n.SetGPU(ctx, hwaccel.NVIDIA, map[string]string{"yard": hwaccel.Intel}); err != nil {
		t.Fatal(err)
	}
	saved, err := config.ReadSettings(filepath.Join(dir, "settings.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if saved.GPU != hwaccel.NVIDIA {
		t.Fatalf("saved gpu = %q, want nvidia", saved.GPU)
	}
	if p := saved.Cameras["yard"].GPU; p == nil || *p != hwaccel.Intel {
		t.Fatalf("saved camera gpu = %v, want intel", p)
	}

	// A reload of the same files has both.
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
	if again.Node.GPU != hwaccel.NVIDIA || again.Pool.Cameras["yard"].GPU != hwaccel.Intel {
		t.Fatalf("reloaded gpu = %q, camera = %q, want nvidia and intel",
			again.Node.GPU, again.Pool.Cameras["yard"].GPU)
	}

	// An empty choice returns the camera to the default.
	if err := n.SetGPU(ctx, hwaccel.NVIDIA, map[string]string{"yard": ""}); err != nil {
		t.Fatal(err)
	}
	if got := n.Pool().Cameras["yard"].GPU; got != "" {
		t.Fatalf("the pool kept the camera on %q", got)
	}
	saved, err = config.ReadSettings(filepath.Join(dir, "settings.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if p := saved.Cameras["yard"].GPU; p == nil || *p != "" {
		t.Fatalf("saved camera gpu = %v, want an empty choice", p)
	}
}

// Leaving the cameras out of SetGPU keeps their choices.
func TestSetGPUKeepsOmittedChoices(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	n := gpuNode(t, dir, probeFFmpeg(t), "")
	if err := n.SetGPU(ctx, hwaccel.NVIDIA, map[string]string{"yard": hwaccel.Intel}); err != nil {
		t.Fatal(err)
	}
	if err := n.SetGPU(ctx, hwaccel.Auto, nil); err != nil {
		t.Fatal(err)
	}
	if got := n.Pool().Cameras["yard"].GPU; got != hwaccel.Intel {
		t.Fatalf("the camera's choice became %q", got)
	}
	saved, err := config.ReadSettings(filepath.Join(dir, "settings.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if p := saved.Cameras["yard"].GPU; p == nil || *p != hwaccel.Intel {
		t.Fatalf("saved camera gpu = %v, want intel", p)
	}
	if saved.GPU != hwaccel.Auto {
		t.Fatalf("saved gpu = %q, want auto", saved.GPU)
	}
}

// An unknown camera or mode is refused and changes nothing.
func TestSetGPURefusesUnknownCamerasAndModes(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	n := gpuNode(t, dir, probeFFmpeg(t), "")
	if err := n.SetGPU(ctx, hwaccel.NVIDIA, nil); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "settings.yml")
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name string
		own  map[string]string
	}{
		{"an unknown camera", map[string]string{"nope": hwaccel.AMD}},
		{"an unknown camera beside a known one", map[string]string{"yard": hwaccel.AMD, "nope": hwaccel.AMD}},
		{"an unknown mode", map[string]string{"yard": "quantum"}},
	} {
		err := n.SetGPU(ctx, hwaccel.AMD, c.own)
		var bad BadSetting
		if !errors.As(err, &bad) {
			t.Fatalf("%s: got %v, want BadSetting", c.name, err)
		}
		if s := n.GPU().Status(); s.Mode != hwaccel.NVIDIA || len(s.Own) != 0 {
			t.Fatalf("%s changed the gpu: %+v", c.name, s)
		}
		after, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if string(after) != string(before) {
			t.Fatalf("%s changed the settings file", c.name)
		}
	}
}

// A graphics card change alone does not reconnect a camera: the runner key
// leaves it out, though the camera key has it.
func TestRunnerKeyIgnoresTheGPUChoice(t *testing.T) {
	c := config.CameraConfig{URL: "rtsp://x/1", GPU: hwaccel.NVIDIA}
	other := c
	other.GPU = hwaccel.AMD
	if runnerKey(c) != runnerKey(other) {
		t.Fatal("a gpu change restarts the camera")
	}
	if cameraKey(c) == cameraKey(other) {
		t.Fatal("cameraKey does not see the gpu change")
	}
}

// Memory settings saved with SetCameras keep the camera's gpu choice.
func TestSetCamerasKeepsTheGPUChoice(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	n := gpuNode(t, dir, probeFFmpeg(t), "")
	if err := n.SetGPU(ctx, hwaccel.NVIDIA, map[string]string{"yard": hwaccel.AMD}); err != nil {
		t.Fatal(err)
	}
	if err := n.SetCameras(ctx, map[string]config.CameraSetting{"yard": {HotWindow: config.Duration(time.Minute)}}); err != nil {
		t.Fatal(err)
	}
	if got := n.Pool().Cameras["yard"].GPU; got != hwaccel.AMD {
		t.Fatalf("the pool's camera gpu became %q", got)
	}
	saved, err := config.ReadSettings(filepath.Join(dir, "settings.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if p := saved.Cameras["yard"].GPU; p == nil || *p != hwaccel.AMD {
		t.Fatalf("saved camera gpu = %v, want amd", p)
	}
}

// Renaming a camera keeps its gpu choice, in the pool and in the saved settings.
func TestRenameCameraKeepsTheGPUChoice(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	n := gpuNode(t, dir, probeFFmpeg(t), "")
	if err := n.SetGPU(ctx, hwaccel.NVIDIA, map[string]string{"yard": hwaccel.AMD}); err != nil {
		t.Fatal(err)
	}
	if err := n.RenameCamera("yard", "lawn"); err != nil {
		t.Fatal(err)
	}
	if got := n.Pool().Cameras["lawn"].GPU; got != hwaccel.AMD {
		t.Fatalf("the pool's camera gpu became %q", got)
	}
	saved, err := config.ReadSettings(filepath.Join(dir, "settings.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if p := saved.Cameras["lawn"].GPU; p == nil || *p != hwaccel.AMD {
		t.Fatalf("saved camera gpu = %v, want amd", p)
	}
	waitFor(t, "the renamed camera's choice in the status", func() bool {
		return n.GPU().Status().Own["lawn"] == hwaccel.AMD
	})
}

// GPUStatus lists every camera that can choose.
func TestGPUStatusListsAllCameras(t *testing.T) {
	n := gpuNodePool(t, t.TempDir(), probeFFmpeg(t), "",
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}, door: {url: \"rtsp://x/2\"}}}\n")
	s := n.GPUStatus(context.Background())
	if !slices.Equal(s.All, []string{"door", "yard"}) {
		t.Fatalf("all cameras = %q, want door and yard", s.All)
	}
}

// A pool that comes from elsewhere with another choice reaches the GPU.
func TestAPoolWithAnotherGPUChoiceReachesTheStatus(t *testing.T) {
	n := gpuNode(t, t.TempDir(), probeFFmpeg(t), "")
	p := *n.Pool()
	p.Cameras = maps.Clone(p.Cameras)
	cam := p.Cameras["yard"]
	cam.GPU = hwaccel.NVIDIA
	p.Cameras["yard"] = cam
	p.Version++
	if err := n.applyPool(&p); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the camera's choice in the status", func() bool {
		return n.GPU().Status().Own["yard"] == hwaccel.NVIDIA
	})
}
