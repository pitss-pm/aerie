package camdb

import (
	"os"
	"path/filepath"
	"strings"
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

func open(t *testing.T, path string) *DB {
	t.Helper()
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	return d
}

func TestDeviceKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "aerie.db")
	d := open(t, path)
	file := cams{"door": cam("rtsp://a/1"), "yard": cam("rtsp://a/2")}
	if _, err := d.Import(file, file, nil); err != nil {
		t.Fatal(err)
	}

	// A present camera takes a key and gives it back; an unknown one is rejected.
	key := Key{DeviceID: "dev123", LocalKey: "0123456789abcdef-secret"}
	if err := d.SetKey("door", key); err != nil {
		t.Fatal(err)
	}
	if err := d.SetKey("nope", key); err == nil {
		t.Fatal("keying an unknown camera must fail")
	}
	got, ok, err := d.Key("door")
	if err != nil || !ok || got != key {
		t.Fatalf("Key door = %v %v %v", got, ok, err)
	}
	if got, ok, _ := d.Key("yard"); !ok || got.Set() {
		t.Fatalf("yard should be present with no key: %v %v", got, ok)
	}
	if _, ok, _ := d.Key("nope"); ok {
		t.Fatal("an unknown camera must not report ok")
	}

	// Keys lists only the cameras that have one.
	all, err := d.Keys()
	if err != nil || len(all) != 1 || all["door"] != key {
		t.Fatalf("Keys = %v %v", all, err)
	}

	// The key must not leak into the camera's config blob, so a YAML export
	// (which marshals only the config) cannot carry it.
	var cfg string
	if err := d.db.QueryRow(`SELECT config FROM cameras WHERE name = 'door'`).Scan(&cfg); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(cfg, "dev123") || strings.Contains(cfg, "0123456789abcdef-secret") {
		t.Fatalf("the key leaked into the config blob: %s", cfg)
	}

	// A rename carries the key with the camera.
	if err := d.Rename("door", "front"); err != nil {
		t.Fatal(err)
	}
	if got, ok, _ := d.Key("front"); !ok || got != key {
		t.Fatalf("after rename: %v %v", got, ok)
	}

	// Re-running the config keeps the key even when the camera's config changes.
	file2 := cams{"front": cam("rtsp://a/CHANGED"), "yard": cam("rtsp://a/2")}
	if err := d.Sync(file2, nil); err != nil {
		t.Fatal(err)
	}
	if got, ok, _ := d.Key("front"); !ok || got != key {
		t.Fatalf("key lost after Sync: %v %v", got, ok)
	}

	// Clearing leaves the camera but drops the key.
	if err := d.ClearKey("front"); err != nil {
		t.Fatal(err)
	}
	if got, ok, _ := d.Key("front"); !ok || got.Set() {
		t.Fatalf("after clear: %v %v", got, ok)
	}
	if all, _ := d.Keys(); len(all) != 0 {
		t.Fatalf("Keys after clear: %v", all)
	}

	// A removed camera does not report its key.
	if err := d.SetKey("yard", key); err != nil {
		t.Fatal(err)
	}
	if err := d.Sync(cams{"front": cam("rtsp://a/CHANGED")}, nil); err != nil {
		t.Fatal(err) // drops yard
	}
	if _, ok, _ := d.Key("yard"); ok {
		t.Fatal("a removed camera must not report a key")
	}
}

func TestSnapshot(t *testing.T) {
	dir := t.TempDir()
	d := open(t, filepath.Join(dir, "aerie.db"))
	file := cams{"door": cam("rtsp://a/1")}
	if _, err := d.Import(file, file, nil); err != nil {
		t.Fatal(err)
	}
	if err := d.SetKey("door", Key{DeviceID: "x", LocalKey: "y"}); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dir, "snap.db")
	if err := d.Snapshot(dest); err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Stat(dest); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("snapshot must be private: %v %v", fi, err)
	}
	// The snapshot is a usable, complete copy.
	d2 := open(t, dest)
	if k, ok, _ := d2.Key("door"); !ok || k.DeviceID != "x" {
		t.Fatalf("snapshot missing data: %v %v", k, ok)
	}
	// Snapshotting onto an existing path must fail rather than clobber it.
	if err := d.Snapshot(dest); err == nil {
		t.Fatal("snapshot over an existing file must fail")
	}
}

func TestMigrateIsIdempotent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "aerie.db")
	// Open twice: the second open runs the migration again over a database
	// that already has the columns, which must not fail.
	d := open(t, path)
	file := cams{"door": cam("rtsp://a/1")}
	if _, err := d.Import(file, file, nil); err != nil {
		t.Fatal(err)
	}
	if err := d.SetKey("door", Key{DeviceID: "d", LocalKey: "k"}); err != nil {
		t.Fatal(err)
	}
	d.Close()

	d2 := open(t, path)
	if got, ok, _ := d2.Key("door"); !ok || got.DeviceID != "d" {
		t.Fatalf("key did not survive reopen: %v %v", got, ok)
	}
}
