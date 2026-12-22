package camdb

import (
	"os"
	"path/filepath"
	"testing"

	"aerie/internal/config"
)

func cam(url string) config.CameraConfig { return config.CameraConfig{URL: url} }

type cams = map[string]config.CameraConfig

func TestImportKeepsChangesAndSources(t *testing.T) {
	path := filepath.Join(t.TempDir(), "aerie.db")
	found := func(name string) bool { return name == "cam_9" }
	load := func(file, now cams) (cams, map[string]string, *DB) {
		t.Helper()
		d, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { d.Close() })
		got, err := d.Import(file, now, found)
		if err != nil {
			t.Fatal(err)
		}
		src, err := d.Sources()
		if err != nil {
			t.Fatal(err)
		}
		return got, src, d
	}
	file := cams{"door": cam("rtsp://a/1"), "yard": cam("rtsp://a/2")}
	now := cams{"door": cam("rtsp://a/1"), "yard": cam("rtsp://a/2"), "cam_9": cam("rtsp://a/9")}

	got, src, d := load(file, now)
	if len(got) != 3 || src["door"] != YAML || src["cam_9"] != Discovered {
		t.Fatalf("first import: %v %v", got, src)
	}
	if fi, err := os.Stat(path); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("the database must be private: %v %v", fi.Mode(), err)
	}
	// A new address, a camera added by hand and one removed by hand.
	got["door"] = cam("rtsp://b/1")
	got["gate"] = cam("rtsp://a/3")
	delete(got, "yard")
	if err := d.Sync(got, found); err != nil {
		t.Fatal(err)
	}

	// The same file again keeps all of that.
	got, src, _ = load(file, cams{"door": cam("rtsp://a/1"), "yard": cam("rtsp://a/2")})
	if got["door"].URL != "rtsp://b/1" || got["gate"].URL != "rtsp://a/3" || src["gate"] != Manual || got["cam_9"].URL == "" {
		t.Fatalf("second import: %v %v", got, src)
	}
	if _, ok := got["yard"]; ok {
		t.Fatal("a removed camera came back")
	}

	// An edited entry wins, and a camera dropped from the file goes.
	file = cams{"door": cam("rtsp://c/1")}
	got, _, _ = load(file, cams{"door": cam("rtsp://c/1")})
	if got["door"].URL != "rtsp://c/1" || len(got) != 3 {
		t.Fatalf("edited entry: %v", got)
	}
	got, _, _ = load(cams{}, cams{})
	if _, ok := got["door"]; ok || len(got) != 2 {
		t.Fatalf("dropped entry: %v", got)
	}
}
