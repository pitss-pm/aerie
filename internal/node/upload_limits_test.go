package node

import (
	"context"
	"log/slog"
	"path/filepath"
	"testing"

	"aerie/internal/config"
)

// Upload limits are kept in the pool and in the settings file, and changing
// where video is stored does not reset them.
func TestUploadLimitsAreSavedAndKeptWhenStorageChanges(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + file + "}\npool: {storage: {type: discard}}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}

	want := config.LimitSetting{MaxRate: 2 << 20, Concurrency: 8}
	if err := n.SetUploadLimits(want); err != nil {
		t.Fatal(err)
	}
	if got := n.Pool().Storage; got.MaxUploadRate != want.MaxRate || got.Concurrency != want.Concurrency {
		t.Fatalf("pool: %+v", got)
	}
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Limits == nil || *saved.Limits != want {
		t.Fatalf("saved: %+v", saved.Limits)
	}

	if err := n.SetStorage(context.Background(), config.StorageConfig{Type: "discard"}); err != nil {
		t.Fatal(err)
	}
	if got := n.Pool().Storage; got.Type != "discard" || got.MaxUploadRate != want.MaxRate || got.Concurrency != want.Concurrency {
		t.Fatalf("after the storage change: %+v", got)
	}
	if saved, err = config.ReadSettings(file); err != nil || saved.Limits == nil || *saved.Limits != want {
		t.Fatalf("saved after the storage change: %+v %v", saved.Limits, err)
	}
}

func TestUploadLimitsRejectBadValues(t *testing.T) {
	cfg, err := config.Parse([]byte("node: {id: n}\npool: {storage: {type: discard}}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	before := n.Pool().Storage
	for _, l := range []config.LimitSetting{
		{MaxRate: 1, Concurrency: 4},
		{MaxRate: config.MinUploadRate - 1, Concurrency: 4},
		{MaxRate: 0, Concurrency: 0},
		{MaxRate: 0, Concurrency: -1},
		{MaxRate: 0, Concurrency: config.MaxUploadConcurrency + 1},
	} {
		if err := n.SetUploadLimits(l); err == nil {
			t.Errorf("accepted %+v", l)
		}
	}
	if got := n.Pool().Storage; got.MaxUploadRate != before.MaxUploadRate || got.Concurrency != before.Concurrency {
		t.Fatalf("a refused setting changed the pool: %+v", got)
	}
}
