package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"aerie/internal/archive"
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

// A standalone node (EnableAerie without nvr.config) with a managed disk
// storage answers GET /api/aerie/retention with a JSON array for cameras:
// the pool's cameras when there are any, otherwise [] and never null.
func TestStandaloneRetentionCamerasArray(t *testing.T) {
	dir := t.TempDir()
	disk := filepath.Join(dir, "recordings")
	if err := os.Mkdir(disk, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, pool := range map[string]string{
		"no cameras":  "",
		"pool camera": "\npool: {cameras: {cam0: {url: \"rtsp://127.0.0.1:1/cam0\"}}}",
	} {
		t.Run(name, func(t *testing.T) {
			yaml := "node: {id: n, disks: [" + disk + "]}\napi: {token: s3cret}" + pool
			cfg, err := config.Parse([]byte(yaml))
			if err != nil {
				t.Fatal(err)
			}
			log := slog.New(slog.DiscardHandler)
			n, err := node.New(cfg, log)
			if err != nil {
				t.Fatal(err)
			}
			a := New(n).EnableAerie(log)

			rec := httptest.NewRecorder()
			req := httptest.NewRequest("PUT", "/api/aerie/settings/storage", strings.NewReader(`{"type":"disk","path":`+strconv.Quote(disk)+`}`))
			req.Header.Set("Content-Type", "application/json")
			a.putStorage(rec, req)
			if rec.Code != 200 {
				t.Fatalf("put disk: %d %s", rec.Code, rec.Body.String())
			}

			// The archive lists the disk and loads its settings in the background.
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			go n.Archive().Run(ctx, func() archive.Policy { return archive.Policy{} })
			var body string
			deadline := time.Now().Add(5 * time.Second)
			for {
				rec = httptest.NewRecorder()
				a.getRetention(rec, httptest.NewRequest("GET", "/api/aerie/retention", nil))
				body = rec.Body.String()
				if rec.Code == 200 || time.Now().After(deadline) {
					break
				}
				time.Sleep(10 * time.Millisecond)
			}
			if rec.Code != 200 {
				t.Fatalf("retention: %d %s", rec.Code, body)
			}
			var got struct {
				Cameras json.RawMessage `json:"cameras"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if len(got.Cameras) == 0 || string(got.Cameras) == "null" {
				t.Fatalf("cameras is not a JSON array: %s", body)
			}
			var cams []string
			if err := json.Unmarshal(got.Cameras, &cams); err != nil {
				t.Fatalf("cameras %s: %v", got.Cameras, err)
			}
			want := 0
			if name == "pool camera" {
				want = 1
			}
			if len(cams) != want || (want == 1 && cams[0] != "cam0") || cams == nil {
				t.Fatalf("cameras = %#v, want %d camera(s)", cams, want)
			}
		})
	}
}
