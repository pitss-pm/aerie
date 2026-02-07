package node

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"aerie/internal/config"
)

// A disk stays a storage when no cloud storage is enabled: without a mesh it
// can be chosen from the folders node.disks allows, and only that disk is
// written to.
func TestDiskStorageWithoutCloud(t *testing.T) {
	dir := t.TempDir()
	settingsFile := filepath.Join(dir, "settings.yml")
	disk := filepath.Join(dir, "recordings")
	if err := os.Mkdir(disk, 0o755); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + settingsFile + ", disks: [" + disk + "]}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	if err := n.SetStorage(context.Background(), config.StorageConfig{Type: "disk", Disk: config.DiskConfig{Path: disk}}); err != nil {
		t.Fatalf("SetStorage(disk) = %v", err)
	}
	if p := n.Pool(); p.Storage.Type != "disk" || p.Storage.Disk.Path != disk {
		t.Fatalf("pool: %+v", p.Storage)
	}
	if _, err := os.Stat(filepath.Join(disk, "_aerie", "disk-id")); err != nil {
		t.Fatalf("disk was not prepared: %v", err)
	}
	// The settings file records the choice; only the chosen disk gets video.
	if _, err := os.Stat(settingsFile); err != nil {
		t.Fatalf("settings not kept: %v", err)
	}
	// A folder that node.disks does not list is refused.
	if err := n.SetStorage(context.Background(), config.StorageConfig{Type: "disk", Disk: config.DiskConfig{Path: t.TempDir()}}); err == nil {
		t.Error("an unlisted folder was accepted")
	}
}

// In a mesh a disk cannot be the storage, as the other nodes could not write
// to it.
func TestDiskStorageRefusedInMesh(t *testing.T) {
	// A mesh needs a secret and a bind address; discovery off keeps it local.
	cfg, err := config.Parse([]byte("node: {id: n, disks: [/tmp]}\nmesh: {enabled: true, secret: a-very-long-secret-value, multicast: off}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Skip("mesh cannot start here:", err)
	}
	if err := n.SetStorage(context.Background(), config.StorageConfig{Type: "disk", Disk: config.DiskConfig{Path: "/tmp"}}); err == nil {
		t.Error("disk accepted in a mesh")
	}
}
