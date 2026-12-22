package node

import (
	"log/slog"
	"path/filepath"
	"testing"

	"aerie/internal/config"
)

// A renamed camera from the file keeps one row and its source over a restart,
// and one added by hand can be removed for good.
func TestCameraDatabaseFollowsRenamesAndRemovals(t *testing.T) {
	yaml := "node: {id: n, settings_file: " + filepath.Join(t.TempDir(), "settings.yml") + "}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n"
	start := func() *Node {
		cfg, err := config.Parse([]byte(yaml))
		if err != nil {
			t.Fatal(err)
		}
		if err := cfg.LoadSettings(); err != nil {
			t.Fatal(err)
		}
		n, err := New(cfg, slog.New(slog.DiscardHandler))
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	sources := func(n *Node) map[string]string {
		out := map[string]string{}
		for _, c := range n.Discovery().Declared {
			out[c.Name] = c.Source
		}
		return out
	}
	n := start()
	if err := n.RenameCamera("yard", "lawn"); err != nil {
		t.Fatal(err)
	}
	if err := n.AddManualCamera("gate", "rtsp://x/2", ""); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		got := sources(n)
		if len(got) != 2 || got["lawn"] != "yaml" || got["gate"] != "manual" {
			t.Fatalf("sources: %v", got)
		}
		n = start()
	}
	if err := n.RemoveCamera("gate"); err != nil {
		t.Fatal(err)
	}
	if got := sources(start()); len(got) != 1 || got["lawn"] != "yaml" {
		t.Fatalf("after removing: %v", got)
	}
}
