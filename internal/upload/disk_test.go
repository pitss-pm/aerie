package upload

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"aerie/internal/config"
)

func TestDisk(t *testing.T) {
	dir, ctx := t.TempDir(), context.Background()
	id, err := PrepareDisk(dir)
	if err != nil {
		t.Fatal(err)
	}
	if again, err := PrepareDisk(dir); err != nil || again != id {
		t.Fatal("a second ID", again, err)
	}
	cfg := config.StorageConfig{Type: "disk", Prefix: "home", Disk: config.DiskConfig{Path: dir, ID: id}}
	if err := Check(ctx, cfg); err != nil {
		t.Fatal(err)
	}
	d := newDisk(cfg.Disk, cfg.Prefix)
	at := time.Date(2026, 12, 20, 13, 59, 50, 0, time.UTC)
	var refs []string
	for i := range 4 {
		start := at.Add(time.Duration(i) * 30 * time.Minute)
		ref, err := d.PutRef(ctx, withMotion(Key("home", "yard", "n", start, uint64(i)), i), strings.NewReader("video"), 5, nil)
		if err != nil {
			t.Fatal(err)
		}
		refs = append(refs, ref)
	}
	os.WriteFile(filepath.Join(dir, "home", "holiday.jpg"), nil, 0o644)
	list := func(from time.Time) (out []Object) {
		if err := d.List(ctx, from, func(o []Object) error { out = append(out, o...); return nil }); err != nil {
			t.Fatal(err)
		}
		return
	}
	if l := list(time.Time{}); len(l) != 4 || l[3].Motion != 3 || !l[3].Analysed || l[0].Size != 5 || !l[0].Start.Equal(at) {
		t.Fatalf("%+v", l)
	}
	if l := list(at.Add(70 * time.Minute)); len(l) != 1 {
		t.Fatalf("%d new ones", len(l))
	}
	f, err := d.Open(ctx, refs[0])
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := io.ReadAll(f); string(b) != "video" {
		t.Fatalf("%q", b)
	}
	f.Close()
	for _, ref := range []string{"home/holiday.jpg", "../x", "_aerie/disk-id"} {
		if d.Delete(ctx, ref) == nil {
			t.Errorf("deleted %s", ref)
		}
	}
	for range 2 { // the second time it is already gone
		if err := d.Delete(ctx, refs[0]); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "home/yard/2026/12/20/13")); !os.IsNotExist(err) {
		t.Error("an empty folder is left")
	}
	if l := list(time.Time{}); len(l) != 3 {
		t.Fatalf("%d left", len(l))
	}
	if b, err := d.LoadSettings(ctx); b != nil || err != nil {
		t.Fatal(b, err)
	}
	if err := d.SaveSettings(ctx, []byte("{}")); err != nil {
		t.Fatal(err)
	}
	if b, _ := d.LoadSettings(ctx); string(b) != "{}" {
		t.Fatal(string(b))
	}
	if total, used, err := d.Quota(ctx); err != nil || total <= 0 || used <= 0 || used > total {
		t.Fatal(total, used, err)
	}

	// With the disk unmounted, another one shows at the same place.
	cfg.Disk.Path = t.TempDir()
	if err := newDisk(cfg.Disk, "home").Put(ctx, refs[1], strings.NewReader("x"), 1, nil); err == nil || !strings.Contains(err.Error(), "mounted") {
		t.Fatal("wrote to the wrong disk:", err)
	}
	if l, _ := os.ReadDir(cfg.Disk.Path); len(l) != 0 {
		t.Error("left something behind")
	}
}
