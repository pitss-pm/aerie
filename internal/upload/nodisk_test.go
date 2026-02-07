package upload

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The packages on the path from a camera to remote storage must not write
// files: recordings live in memory until they are streamed to the sink.
// A local disk is only used when it is chosen as the storage itself, in
// disk.go, which is left out here.
func TestVideoPathNeverWritesFiles(t *testing.T) {
	for _, dir := range []string{"..", "../buffer", "../archive", "../source", "../tsseg", "../live"} {
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range entries {
			name := e.Name()
			if e.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") || name == "disk.go" {
				continue
			}
			b, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatal(err)
			}
			for _, call := range []string{".Create(", ".CreateTemp(", ".Mkdir", ".OpenFile(", ".WriteFile(", ".Rename("} {
				if strings.Contains(string(b), call) {
					t.Errorf("%s uses %s; camera video must never be written to disk", filepath.Join(dir, name), call)
				}
			}
		}
	}
}
