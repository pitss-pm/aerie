package node

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"aerie/internal/camdb"
	"aerie/internal/config"
)

func startNode(t *testing.T, dir, configPath string) *Node {
	t.Helper()
	yaml := "node: {id: n, settings_file: " + filepath.Join(dir, "settings.yml") + "}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n"
	if err := os.WriteFile(configPath, []byte(yaml), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Parse([]byte(yaml))
	if err != nil {
		t.Fatal(err)
	}
	cfg.SourcePath = configPath
	if err := cfg.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func TestWriteConfigYAMLKeepsCamerasButNotDeviceKeys(t *testing.T) {
	dir := t.TempDir()
	configPath := filepath.Join(dir, "config.yml")
	n := startNode(t, dir, configPath)

	if err := n.AddManualCamera("gate", "rtsp://x/2", ""); err != nil {
		t.Fatal(err)
	}
	// A secret device key on a camera must never reach the YAML.
	const secret = "0123456789abcdef-secret"
	if err := n.Cameras().SetKey("gate", camdb.Key{DeviceID: "dev-xyz", LocalKey: secret}); err != nil {
		t.Fatal(err)
	}

	path, err := n.WriteConfigYAML()
	if err != nil {
		t.Fatal(err)
	}
	if path != configPath {
		t.Fatalf("wrote %q, want %q", path, configPath)
	}
	written, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(written), secret) || strings.Contains(string(written), "dev-xyz") {
		t.Fatalf("the device key leaked into the YAML:\n%s", written)
	}
	// The file is private and re-parses with both cameras present.
	if fi, _ := os.Stat(configPath); fi.Mode().Perm() != 0o600 {
		t.Fatalf("the config must be private, got %v", fi.Mode().Perm())
	}
	got, err := config.Parse(written)
	if err != nil {
		t.Fatalf("the written config does not parse: %v", err)
	}
	if _, ok := got.Pool.Cameras["gate"]; !ok {
		t.Fatalf("the added camera is missing from the export: %v", got.Pool.Cameras)
	}
	// The previous file was kept as a backup.
	if _, err := os.Stat(configPath + ".bak"); err != nil {
		t.Fatalf("no .bak kept: %v", err)
	}
}

func TestWriteConfigYAMLRefusesWhenNoFile(t *testing.T) {
	dir := t.TempDir()
	n := startNode(t, dir, filepath.Join(dir, "config.yml"))
	n.cfg.SourcePath = "" // as if started from stdin, a URL or AERIE_CONFIG
	if _, err := n.WriteConfigYAML(); err != ErrNoConfigFile {
		t.Fatalf("want ErrNoConfigFile, got %v", err)
	}
}

// memStore is a tiny in-memory Store for the node-level backup smoke test.
type memStore struct {
	mu       sync.Mutex
	objs     map[string][]byte
	settings []byte
}

func (s *memStore) PutRef(_ context.Context, key string, r io.Reader, _ int64, _ map[string]string) (string, error) {
	b, err := io.ReadAll(r)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.objs[key] = b
	return key, nil
}
func (s *memStore) Open(_ context.Context, ref string) (io.ReadCloser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return io.NopCloser(bytes.NewReader(s.objs[ref])), nil
}
func (s *memStore) Delete(_ context.Context, ref string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.objs, ref)
	return nil
}
func (s *memStore) LoadSettings(context.Context) ([]byte, error) { return s.settings, nil }
func (s *memStore) SaveSettings(_ context.Context, b []byte) error {
	s.settings = append([]byte(nil), b...)
	return nil
}

// This exercises the real seams the node wires in: camdb.Snapshot (VACUUM
// INTO) and the camdb-open validity check, through a full create/restore.
func TestBackupRoundTripWithRealDatabase(t *testing.T) {
	dir := t.TempDir()
	n := startNode(t, dir, filepath.Join(dir, "config.yml"))
	if err := n.AddManualCamera("gate", "rtsp://x/2", ""); err != nil {
		t.Fatal(err)
	}
	if err := n.Cameras().SetKey("gate", camdb.Key{DeviceID: "d", LocalKey: "k"}); err != nil {
		t.Fatal(err)
	}
	svc := n.Backups()
	if svc == nil {
		t.Fatal("no backup service")
	}
	store := &memStore{objs: map[string][]byte{}}
	ctx := context.Background()

	rec, err := svc.Create(ctx, store)
	if err != nil {
		t.Fatal(err)
	}

	// Drop the key and the camera straight in the live database, then restore.
	if err := n.Cameras().ClearKey("gate"); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(dir, "aerie.db")
	if _, err := svc.Restore(ctx, store, rec.ID); err != nil {
		t.Fatal(err)
	}
	// The running node holds the old file open, so the restored database is on
	// disk for the next start: open it fresh and confirm the key is back.
	fresh, err := camdb.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer fresh.Close()
	if k, ok, _ := fresh.Key("gate"); !ok || k.LocalKey != "k" {
		t.Fatalf("restored database missing the key: %v %v", k, ok)
	}
}
