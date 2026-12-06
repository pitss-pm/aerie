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

// The extras API round-trips the master switch, detection types and per-camera
// switches, keeps the maps as JSON objects when empty, and still accepts the
// older payload that only has motion, detection and events.
func TestExtrasAPI(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + file + "}\napi: {token: s3cret}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}, door: {url: \"rtsp://x/2\"}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	h := s.Handler()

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
	extras := func() map[string]any {
		w := do("GET", "/api/aerie/settings", "")
		if w.Code != http.StatusOK {
			t.Fatalf("get settings: %d %s", w.Code, w.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		m, ok := body["extras"].(map[string]any)
		if !ok {
			t.Fatalf("extras is not an object: %s", w.Body.String())
		}
		return m
	}

	sensitivity := func(got map[string]any) map[string]any {
		m, ok := got["sensitivity"].(map[string]any)
		if !ok {
			t.Fatalf("sensitivity is not an object: %#v", got["sensitivity"])
		}
		return m
	}

	// Defaults: everything on, maps encoded as {} rather than null, and the
	// effective sensitivity defaults are filled in.
	got := extras()
	if got["enabled"] != true || got["motion"] != true || got["detection"] != true || got["events"] != true {
		t.Fatalf("default switches: %v", got)
	}
	for _, key := range []string{"types", "cameras"} {
		m, ok := got[key].(map[string]any)
		if !ok || len(m) != 0 {
			t.Fatalf("%s should be an empty object: %#v", key, got[key])
		}
	}
	sens := sensitivity(got)
	if sens["motion_threshold"] != float64(30) || sens["motion_contour_area"] != float64(10) ||
		sens["detection_min_share"] != 0.001 || sens["detection_min_area"] != float64(0) {
		t.Fatalf("default sensitivity: %#v", sens)
	}

	// Full round-trip with master off, types, cameras and sensitivity.
	w := do("PUT", "/api/aerie/settings/extras", `{"enabled":false,"motion":true,"detection":true,"events":true,`+
		`"types":{"person":false,"car":true},"cameras":{"yard":false},`+
		`"sensitivity":{"motion_threshold":50,"motion_contour_area":40,"detection_min_share":0.005,"detection_min_area":120}}`)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"success": true`) {
		t.Fatalf("put extras: %d %s", w.Code, w.Body.String())
	}
	if n.DetectionEnabledOn() || !n.MotionOn() || !n.DetectionOn() || !n.EventsOn() {
		t.Fatalf("node switches: %+v", n.Extras())
	}
	wantSens := config.SensitivitySetting{MotionThreshold: 50, MotionArea: 40, DetectionMinShare: 0.005, DetectionMinArea: 120}
	if n.Extras().Sensitivity != wantSens {
		t.Fatalf("node sensitivity: %+v", n.Extras().Sensitivity)
	}
	got = extras()
	if got["enabled"] != false || got["motion"] != true || got["detection"] != true || got["events"] != true {
		t.Fatalf("extras after put: %v", got)
	}
	sens = sensitivity(got)
	if sens["motion_threshold"] != float64(50) || sens["motion_contour_area"] != float64(40) ||
		sens["detection_min_share"] != 0.005 || sens["detection_min_area"] != float64(120) {
		t.Fatalf("sensitivity after put: %#v", sens)
	}
	types, _ := got["types"].(map[string]any)
	cameras, _ := got["cameras"].(map[string]any)
	if types["person"] != false || types["car"] != true || len(types) != 2 {
		t.Fatalf("types: %#v", got["types"])
	}
	if cameras["yard"] != false || len(cameras) != 1 {
		t.Fatalf("cameras: %#v", got["cameras"])
	}
	if n.CameraDetectionOn("yard") || !n.CameraDetectionOn("door") || n.Extras().TypeOn("person") || !n.Extras().TypeOn("car") {
		t.Fatalf("node per-type/per-camera switches: %+v", n.Extras())
	}
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Extras == nil || saved.Extras.EnabledOn() || saved.Extras.TypeOn("person") || saved.Extras.CameraOn("yard") ||
		saved.Extras.Sensitivity != wantSens {
		t.Fatalf("extras were not saved: %+v", saved.Extras)
	}

	// Older payload: omitted enabled/types/cameras/sensitivity mean on,
	// empty maps and default sensitivity.
	w = do("PUT", "/api/aerie/settings/extras", `{"motion":true,"detection":false,"events":true}`)
	if w.Code != http.StatusOK {
		t.Fatalf("put static extras: %d %s", w.Code, w.Body.String())
	}
	if !n.DetectionEnabledOn() || !n.MotionOn() || n.DetectionOn() || !n.EventsOn() {
		t.Fatalf("static payload switches: %+v", n.Extras())
	}
	if n.Extras().Sensitivity != (config.SensitivitySetting{}) {
		t.Fatalf("static payload sensitivity: %+v", n.Extras().Sensitivity)
	}
	got = extras()
	if got["enabled"] != true || got["detection"] != false {
		t.Fatalf("static extras: %v", got)
	}
	for _, key := range []string{"types", "cameras"} {
		m, ok := got[key].(map[string]any)
		if !ok || len(m) != 0 {
			t.Fatalf("%s after static payload should be {}: %#v", key, got[key])
		}
	}
	sens = sensitivity(got)
	if sens["motion_threshold"] != float64(30) || sens["motion_contour_area"] != float64(10) ||
		sens["detection_min_share"] != 0.001 || sens["detection_min_area"] != float64(0) {
		t.Fatalf("static payload sensitivity defaults: %#v", sens)
	}

	// A partial sensitivity block fills the rest with defaults.
	w = do("PUT", "/api/aerie/settings/extras", `{"enabled":true,"motion":true,"detection":true,"events":true,`+
		`"sensitivity":{"detection_min_share":0.003}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("put partial sensitivity: %d %s", w.Code, w.Body.String())
	}
	sens = sensitivity(extras())
	if sens["motion_threshold"] != float64(30) || sens["motion_contour_area"] != float64(10) ||
		sens["detection_min_share"] != 0.003 || sens["detection_min_area"] != float64(0) {
		t.Fatalf("partial sensitivity: %#v", sens)
	}

	// Invalid sensitivity values are rejected with 400 and leave settings as
	// they were.
	for _, body := range []string{
		`{"sensitivity":{"motion_threshold":300}}`,
		`{"sensitivity":{"motion_threshold":-1}}`,
		`{"sensitivity":{"motion_contour_area":10001}}`,
		`{"sensitivity":{"detection_min_share":1.5}}`,
		`{"sensitivity":{"detection_min_share":-0.1}}`,
		`{"sensitivity":{"detection_min_area":1000001}}`,
	} {
		w = do("PUT", "/api/aerie/settings/extras", body)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("invalid sensitivity %s: got %d %s, want 400", body, w.Code, w.Body.String())
		}
	}
	if got := n.Extras().Sensitivity.DetectionMinShare; got != 0.003 {
		t.Fatalf("invalid payload changed sensitivity: %+v", n.Extras().Sensitivity)
	}
	saved, err = config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Extras == nil || saved.Extras.Sensitivity.DetectionMinShare != 0.003 {
		t.Fatalf("invalid payload was saved: %+v", saved.Extras)
	}
}
