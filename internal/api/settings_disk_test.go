package api

import (
	"encoding/json"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/node"
)

// Disk storage stays offered when no cloud storage is enabled: the settings
// API lists it with the folders node.disks allows, and saves it.
func TestSettingsOfferDiskStorage(t *testing.T) {
	dir := t.TempDir()
	disk := filepath.Join(dir, "recordings")
	if err := os.Mkdir(disk, 0o755); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Parse([]byte("node: {id: n, disks: [" + disk + "]}\napi: {token: s3cret}\n"))
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.DiscardHandler)
	n, err := node.New(cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	a := &nvrAPI{s: New(n), log: log}

	rec := httptest.NewRecorder()
	a.getSettings(rec, httptest.NewRequest("GET", "/api/aerie/settings", nil))
	if rec.Code != 200 {
		t.Fatalf("get settings: %d %s", rec.Code, rec.Body.String())
	}
	var got struct {
		Kinds []struct {
			Type string `json:"type"`
		} `json:"kinds"`
		Disks []struct {
			Path string `json:"path"`
		} `json:"disks"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	offered := false
	for _, k := range got.Kinds {
		offered = offered || k.Type == "disk"
	}
	if !offered || len(got.Disks) != 1 || got.Disks[0].Path != disk {
		t.Fatalf("disk not offered: %s", rec.Body.String())
	}

	rec = httptest.NewRecorder()
	req := httptest.NewRequest("PUT", "/api/aerie/settings/storage", strings.NewReader(`{"type":"disk","path":`+strconv.Quote(disk)+`}`))
	req.Header.Set("Content-Type", "application/json")
	a.putStorage(rec, req)
	if rec.Code != 200 {
		t.Fatalf("put disk: %d %s", rec.Code, rec.Body.String())
	}
	if p := n.Pool(); p.Storage.Type != "disk" || p.Storage.Disk.Path != disk {
		t.Fatalf("pool: %+v", p.Storage)
	}
}
