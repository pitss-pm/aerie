package node

import (
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"aerie/internal/config"
)

// A node that was handed the pool has it again after a restart, with nobody to
// ask.
func TestPoolSurvivesRestart(t *testing.T) {
	file := filepath.Join(t.TempDir(), "pool.bin")
	start := func(secret string) *Node {
		cfg, err := config.Parse([]byte("node: {id: phone, pool_file: " + file + "}\nmesh: {enabled: true, secret: " + secret + "}"))
		if err != nil {
			t.Fatal(err)
		}
		n, err := New(cfg, slog.New(slog.DiscardHandler))
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	p, err := config.ParsePool([]byte(`version: 4
storage: {type: s3, s3: {bucket: b, access_key: k, secret_key: very-private}}
cameras: {yard: {url: "rtsp://10.0.0.5/live"}}`))
	if err != nil {
		t.Fatal(err)
	}
	if err := start("sixteen-characters-long").UpdatePool(p); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(file)
	if err != nil || strings.Contains(string(b), "very-private") || strings.Contains(string(b), "rtsp:") {
		t.Fatal("not saved encrypted", err)
	}
	if i, _ := os.Stat(file); i.Mode().Perm() != 0o600 {
		t.Error(i.Mode())
	}
	got := start("sixteen-characters-long").Pool()
	if got.Version != p.Version || got.Cameras["yard"].URL != "rtsp://10.0.0.5/live" || got.Storage.S3.SecretKey != "very-private" {
		t.Fatalf("%+v", got)
	}
	if len(start("another-secret-entirely!").Pool().Cameras) != 0 {
		t.Error("opened with another secret")
	}
}
