package config

import (
	"strings"
	"testing"

	"aerie/internal/hwaccel"
)

// node.gpu takes each mode, including a bare off, and is empty when unset.
func TestGPUConfig(t *testing.T) {
	for _, c := range []struct {
		yaml string
		want string
	}{
		{"", ""},
		{"gpu: off", hwaccel.Off},
		{"gpu: auto", hwaccel.Auto},
		{"gpu: nvidia", hwaccel.NVIDIA},
		{"gpu: amd", hwaccel.AMD},
		{"gpu: intel", hwaccel.Intel},
	} {
		line := "node: {id: n}\n"
		if c.yaml != "" {
			line = "node: {id: n, " + c.yaml + "}\n"
		}
		cfg, err := Parse([]byte(line))
		if err != nil {
			t.Errorf("%q: %v", c.yaml, err)
			continue
		}
		if cfg.Node.GPU != c.want {
			t.Errorf("%q parsed as %q, want %q", c.yaml, cfg.Node.GPU, c.want)
		}
	}

	if _, err := Parse([]byte("node: {id: n, gpu: quantum}")); err == nil || !strings.Contains(err.Error(), "node.gpu") {
		t.Fatalf("an unknown mode: %v, want an error naming node.gpu", err)
	}
}

// A camera's gpu takes each mode, including a bare off, and is empty when
// unset. An unknown one is an error that names the camera.
func TestCameraGPUConfig(t *testing.T) {
	for _, c := range []struct {
		yaml string
		want string
	}{
		{"", ""},
		{"gpu: off", hwaccel.Off},
		{"gpu: auto", hwaccel.Auto},
		{"gpu: nvidia", hwaccel.NVIDIA},
		{"gpu: amd", hwaccel.AMD},
		{"gpu: intel", hwaccel.Intel},
	} {
		line := "node: {id: n}\npool:\n  cameras:\n    yard: {url: rtsp://x/1"
		if c.yaml != "" {
			line += ", " + c.yaml
		}
		line += "}\n"
		cfg, err := Parse([]byte(line))
		if err != nil {
			t.Errorf("%q: %v", c.yaml, err)
			continue
		}
		if got := cfg.Pool.Cameras["yard"].GPU; got != c.want {
			t.Errorf("%q parsed as %q, want %q", c.yaml, got, c.want)
		}
	}

	_, err := Parse([]byte("node: {id: n}\npool:\n  cameras:\n    yard: {url: rtsp://x/1, gpu: quantum}\n"))
	if err == nil || !strings.Contains(err.Error(), "yard") || !strings.Contains(err.Error(), "gpu") {
		t.Fatalf("an unknown mode: %v, want an error naming the camera and its gpu", err)
	}
}

// A saved camera gpu wins over the file's: nil leaves it, an empty one clears
// it and a value overrides it.
func TestCameraGPUSettingOverridesTheFile(t *testing.T) {
	ptr := func(s string) *string { return &s }
	for _, c := range []struct {
		name string
		set  *string
		want string
	}{
		{"nil keeps the file's", nil, hwaccel.AMD},
		{"empty clears it", ptr(""), ""},
		{"a value overrides", ptr(hwaccel.NVIDIA), hwaccel.NVIDIA},
	} {
		t.Run(c.name, func(t *testing.T) {
			cfg, err := Parse([]byte("node: {id: n}\npool:\n  cameras:\n    yard: {url: rtsp://x/1, gpu: amd}\n"))
			if err != nil {
				t.Fatal(err)
			}
			Settings{Cameras: map[string]CameraSetting{"yard": {GPU: c.set}}}.Apply(cfg)
			if got := cfg.Pool.Cameras["yard"].GPU; got != c.want {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

// What the UI saved wins over the file, and an empty setting leaves the file's.
func TestGPUSettingOverridesTheFile(t *testing.T) {
	for _, c := range []struct {
		file, saved, want string
	}{
		{hwaccel.AMD, hwaccel.NVIDIA, hwaccel.NVIDIA},
		{hwaccel.AMD, hwaccel.Off, hwaccel.Off},
		{hwaccel.AMD, "", hwaccel.AMD},
		{"", "", ""},
	} {
		cfg, err := Parse([]byte("node: {id: n, gpu: " + c.file + "}\n"))
		if err != nil {
			t.Fatal(err)
		}
		Settings{GPU: c.saved}.Apply(cfg)
		if cfg.Node.GPU != c.want {
			t.Errorf("file %q, saved %q: got %q, want %q", c.file, c.saved, cfg.Node.GPU, c.want)
		}
	}
}
