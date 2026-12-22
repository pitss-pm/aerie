package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/node"
)

func TestManualCameraAndRenameAPI(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	yaml := "node: {id: n, settings_file: " + file + "}\napi: {token: s3cret}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}, door: {url: \"rtsp://x/2\"}}}\n"
	log := slog.New(slog.DiscardHandler)
	start := func() (*node.Node, http.Handler) {
		cfg, err := config.Parse([]byte(yaml))
		if err != nil {
			t.Fatal(err)
		}
		if err := cfg.LoadSettings(); err != nil {
			t.Fatal(err)
		}
		n, err := node.New(cfg, log)
		if err != nil {
			t.Fatal(err)
		}
		s := New(n)
		s.EnableAerie(log)
		return n, s.Handler()
	}
	n, h := start()
	do := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer s3cret")
		if body != "" {
			r.Header.Set("Content-Type", "application/json")
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}

	// Add a camera manually, copying the motion/settings shape of yard.
	w := do("POST", "/api/aerie/cameras", `{"name":"gate","url":"rtsp://10.0.0.9/live","like":"yard"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("add manual camera: %d %s", w.Code, w.Body.String())
	}
	gate, ok := n.Pool().Cameras["gate"]
	if !ok || gate.URL != "rtsp://10.0.0.9/live" {
		t.Fatalf("gate not in pool: %+v", n.Pool().Cameras)
	}
	// Duplicate names and malformed input are refused.
	for _, tc := range []string{
		`{"name":"gate","url":"rtsp://10.0.0.10/live"}`,
		`{"name":"bad name","url":"rtsp://10.0.0.10/live"}`,
		`{"name":"cam2","url":"not-a-url"}`,
		`{"name":"cam2","url":"rtsp://10.0.0.10/live","like":"missing"}`,
	} {
		if w := do("POST", "/api/aerie/cameras", tc); w.Code != http.StatusBadRequest {
			t.Errorf("bad add %s: %d %s", tc, w.Code, w.Body.String())
		}
	}

	// Camera switches and groups follow a rename.
	if w := do("PUT", "/api/aerie/settings/extras", `{"enabled":true,"motion":true,"detection":true,"events":true,"cameras":{"gate":false},"groups":{"outside":["gate","door"]}}`); w.Code != http.StatusOK {
		t.Fatalf("set extras: %d %s", w.Code, w.Body.String())
	}
	w = do("PUT", "/api/aerie/cameras/gate", `{"name":"side"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("rename: %d %s", w.Code, w.Body.String())
	}
	if _, ok := n.Pool().Cameras["gate"]; ok {
		t.Fatal("old camera name still in pool")
	}
	if cam, ok := n.Pool().Cameras["side"]; !ok || cam.URL != "rtsp://10.0.0.9/live" {
		t.Fatalf("side missing: %+v", n.Pool().Cameras)
	}
	if n.Extras().CameraOn("side") {
		t.Fatal("camera switch did not move to the new name")
	}
	if _, ok := n.Extras().Cameras["gate"]; ok {
		t.Fatal("the old camera switch should be gone")
	}
	if got := n.Extras().Groups["outside"]; len(got) != 2 || got[0] != "side" || got[1] != "door" {
		t.Fatalf("groups after rename: %#v", got)
	}
	// Renaming to an existing or invalid name fails.
	for _, tc := range []struct{ path, body string }{
		{"/api/aerie/cameras/side", `{"name":"door"}`},
		{"/api/aerie/cameras/missing", `{"name":"other"}`},
		{"/api/aerie/cameras/side", `{"name":"bad name"}`},
	} {
		if w := do("PUT", tc.path, tc.body); w.Code != http.StatusBadRequest {
			t.Errorf("bad rename %s %s: %d %s", tc.path, tc.body, w.Code, w.Body.String())
		}
	}

	// Discovery reports pool names and both changes survive a restart.
	w = do("GET", "/api/aerie/discovery", "")
	if w.Code != http.StatusOK {
		t.Fatalf("discovery: %d %s", w.Code, w.Body.String())
	}
	var d struct {
		Cameras []string `json:"cameras"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &d); err != nil {
		t.Fatal(err)
	}
	if strings.Join(d.Cameras, ",") != "door,side,yard" {
		t.Fatalf("discovery cameras: %v", d.Cameras)
	}
	n2, _ := start()
	if got := strings.Join(n2.Pool().CameraNames(), ","); !strings.Contains(got, "side") || strings.Contains(got, "gate") {
		t.Fatalf("cameras after restart: %v", got)
	}
	if got := n2.Extras().Groups["outside"]; len(got) != 2 || got[0] != "side" || got[1] != "door" {
		t.Fatalf("groups after restart: %#v", got)
	}
}
