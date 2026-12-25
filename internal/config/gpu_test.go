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
