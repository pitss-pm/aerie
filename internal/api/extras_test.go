package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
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
		t.Fatalf("put older extras: %d %s", w.Code, w.Body.String())
	}
	if !n.DetectionEnabledOn() || !n.MotionOn() || n.DetectionOn() || !n.EventsOn() {
		t.Fatalf("older payload switches: %+v", n.Extras())
	}
	if n.Extras().Sensitivity != (config.SensitivitySetting{}) {
		t.Fatalf("older payload sensitivity: %+v", n.Extras().Sensitivity)
	}
	got = extras()
	if got["enabled"] != true || got["detection"] != false {
		t.Fatalf("older extras: %v", got)
	}
	for _, key := range []string{"types", "cameras"} {
		m, ok := got[key].(map[string]any)
		if !ok || len(m) != 0 {
			t.Fatalf("%s after older payload should be {}: %#v", key, got[key])
		}
	}
	sens = sensitivity(got)
	if sens["motion_threshold"] != float64(30) || sens["motion_contour_area"] != float64(10) ||
		sens["detection_min_share"] != 0.001 || sens["detection_min_area"] != float64(0) {
		t.Fatalf("older payload sensitivity defaults: %#v", sens)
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

// People, camera groups and the face sensitivity fields round-trip through
// the settings API, validate their ranges and stay backward compatible.
func TestExtrasPeopleGroupsFaceSensitivityAPI(t *testing.T) {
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
	sensOf := func(got map[string]any) map[string]any {
		m, ok := got["sensitivity"].(map[string]any)
		if !ok {
			t.Fatalf("sensitivity is not an object: %#v", got["sensitivity"])
		}
		return m
	}

	// Defaults: the people counter is off, groups is an empty object and the
	// face thresholds are filled with their defaults.
	got := extras()
	if got["people"] != false {
		t.Fatalf("people must default off: %v", got["people"])
	}
	if groups, ok := got["groups"].(map[string]any); !ok || len(groups) != 0 {
		t.Fatalf("groups must default to an empty object: %#v", got["groups"])
	}
	sens := sensOf(got)
	if sens["face_min_size"] != float64(24) || sens["people_min_similarity"] != 0.70 ||
		sens["face_merge_similarity"] != 0.75 || sens["people_window_seconds"] != float64(30) {
		t.Fatalf("default face sensitivity: %#v", sens)
	}

	// Full round trip: people on, groups trimmed and deduplicated, face
	// sensitivity set alongside the motion/detection thresholds.
	body := `{"enabled":true,"motion":true,"detection":true,"events":true,"people":true,` +
		`"types":{},"cameras":{},` +
		`"groups":{" outside ":["yard","door","yard"],"empty":[]},` +
		`"sensitivity":{"motion_threshold":35,"motion_contour_area":12,"detection_min_share":0.002,"detection_min_area":150,` +
		`"face_min_size":40,"people_min_similarity":0.85,"face_merge_similarity":0.9,"people_window_seconds":45}}`
	w := do("PUT", "/api/aerie/settings/extras", body)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"success": true`) {
		t.Fatalf("put extras: %d %s", w.Code, w.Body.String())
	}
	if !n.Extras().PeopleOn() {
		t.Fatal("people switch not stored")
	}
	if g := n.Extras().Groups; len(g) != 2 || strings.Join(g["outside"], ",") != "yard,door" || g["empty"] == nil || len(g["empty"]) != 0 {
		t.Fatalf("stored groups: %#v", n.Extras().Groups)
	}
	got = extras()
	if got["people"] != true {
		t.Fatalf("people after put: %v", got["people"])
	}
	groups, ok := got["groups"].(map[string]any)
	if !ok || len(groups) != 2 {
		t.Fatalf("groups after put: %#v", got["groups"])
	}
	if outside, ok := groups["outside"].([]any); !ok || len(outside) != 2 || outside[0] != "yard" || outside[1] != "door" {
		t.Fatalf("outside group: %#v", groups["outside"])
	}
	if empty, ok := groups["empty"].([]any); !ok || len(empty) != 0 {
		t.Fatalf("empty group must be []: %#v", groups["empty"])
	}
	sens = sensOf(got)
	wantSens := map[string]float64{
		"motion_threshold": 35, "motion_contour_area": 12, "detection_min_share": 0.002, "detection_min_area": 150,
		"face_min_size": 40, "people_min_similarity": 0.85, "face_merge_similarity": 0.9, "people_window_seconds": 45,
	}
	for k, v := range wantSens {
		if sens[k] != v {
			t.Errorf("sensitivity %s = %v, want %v", k, sens[k], v)
		}
	}
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Extras == nil || !saved.Extras.PeopleOn() || saved.Extras.Sensitivity.FaceMinSize != 40 ||
		saved.Extras.Sensitivity.PeopleMinSimilarity != 0.85 || saved.Extras.Sensitivity.FaceMergeSimilarity != 0.9 ||
		saved.Extras.Sensitivity.PeopleWindowSeconds != 45 ||
		strings.Join(saved.Extras.Groups["outside"], ",") != "yard,door" {
		t.Fatalf("extras not persisted: %+v", saved.Extras)
	}

	// Invalid ranges and groups are rejected with 400 and change nothing.
	beforeExtras := n.Extras()
	beforeSaved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"face_min_size":7}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"face_min_size":1001}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"face_min_size":-1}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"people_min_similarity":-0.01}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"people_min_similarity":1.01}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"face_merge_similarity":-0.01}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"face_merge_similarity":1.01}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"people_window_seconds":-1}}`,
		`{"people":true,"groups":{"outside":["yard"]},"sensitivity":{"people_window_seconds":3601}}`,
		`{"people":true,"groups":{"":["yard"]}}`,
		`{"people":true,"groups":{"   ":["yard"]}}`,
		`{"people":true,"groups":{"` + strings.Repeat("g", 65) + `":["yard"]}}`,
		`{"people":true,"groups":{"outside":["yard",""]}}`,
		`{"people":true,"groups":{"outside":["yard","garage"]}}`,
	} {
		w = do("PUT", "/api/aerie/settings/extras", bad)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("invalid extras %s: got %d %s, want 400", bad, w.Code, w.Body.String())
		}
		if !n.Extras().PeopleOn() || n.Extras().Sensitivity.FaceMinSize != beforeExtras.Sensitivity.FaceMinSize ||
			len(n.Extras().Groups) != len(beforeExtras.Groups) {
			t.Fatalf("invalid extras %s changed state: %+v", bad, n.Extras())
		}
	}
	afterSaved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(beforeSaved.Extras, afterSaved.Extras) {
		t.Fatalf("invalid extras overwrote saved settings: %+v vs %+v", beforeSaved.Extras, afterSaved.Extras)
	}

	// Valid boundaries are accepted.
	w = do("PUT", "/api/aerie/settings/extras", `{"people":true,"groups":{"outside":["yard"]},`+
		`"sensitivity":{"face_min_size":8,"people_min_similarity":1,"face_merge_similarity":1,"people_window_seconds":3600}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("boundary extras: %d %s", w.Code, w.Body.String())
	}
	w = do("PUT", "/api/aerie/settings/extras", `{"people":false,"groups":{"outside":["door"]},`+
		`"sensitivity":{"face_min_size":1000,"people_min_similarity":0.0001,"face_merge_similarity":0.0001,"people_window_seconds":1}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("boundary extras: %d %s", w.Code, w.Body.String())
	}
	if n.Extras().PeopleOn() || !reflect.DeepEqual(n.Extras().Groups, map[string][]string{"outside": {"door"}}) ||
		n.Extras().Sensitivity.FaceMinSize != 1000 || n.Extras().Sensitivity.FaceMergeSimilarity != 0.0001 ||
		n.Extras().Sensitivity.PeopleWindowSeconds != 1 {
		t.Fatalf("boundary extras stored: %+v", n.Extras())
	}

	// An older payload without people, groups or the face fields keeps the
	// counter off, clears groups and fills the defaults.
	w = do("PUT", "/api/aerie/settings/extras", `{"enabled":true,"motion":true,"detection":true,"events":true}`)
	if w.Code != http.StatusOK {
		t.Fatalf("older extras: %d %s", w.Code, w.Body.String())
	}
	got = extras()
	if got["people"] != false {
		t.Fatalf("older payload enabled people: %v", got["people"])
	}
	if groups, ok := got["groups"].(map[string]any); !ok || len(groups) != 0 {
		t.Fatalf("older payload did not clear groups: %#v", got["groups"])
	}
	sens = sensOf(got)
	if sens["face_min_size"] != float64(24) || sens["people_min_similarity"] != 0.70 ||
		sens["face_merge_similarity"] != 0.75 || sens["people_window_seconds"] != float64(30) {
		t.Fatalf("older payload face defaults: %#v", sens)
	}
}

// Pause on battery round-trips through the settings API, defaults off, and the
// settings report whether detection is paused right now.
func TestExtrasPauseOnBatteryAPI(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + file + "}\napi: {token: s3cret}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n"))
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
	settings := func() map[string]any {
		w := do("GET", "/api/aerie/settings", "")
		if w.Code != http.StatusOK {
			t.Fatalf("get settings: %d %s", w.Code, w.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body
	}
	extras := func() map[string]any {
		got := settings()
		m, ok := got["extras"].(map[string]any)
		if !ok {
			t.Fatalf("extras is not an object: %#v", got["extras"])
		}
		return m
	}

	// Off by default, and nothing is paused without a battery.
	got := settings()
	if got["detection_paused"] != false || extras()["pause_on_battery"] != false {
		t.Fatalf("pause defaults: %v %v", got["detection_paused"], extras()["pause_on_battery"])
	}

	// Turning it on round-trips through PUT and GET.
	if w := do("PUT", "/api/aerie/settings/extras", `{"pause_on_battery":true}`); w.Code != http.StatusOK {
		t.Fatalf("put pause on battery: %d %s", w.Code, w.Body.String())
	}
	if !n.Extras().PauseOnBatteryOn() || extras()["pause_on_battery"] != true {
		t.Fatalf("pause on battery not stored: %+v", n.Extras())
	}
	if got := settings(); got["detection_paused"] != false {
		t.Fatalf("paused without a battery: %v", got["detection_paused"])
	}

	// A reported battery that is discharging pauses detection; charging
	// does not.
	n.SetBattery(20, false)
	if got := settings(); got["detection_paused"] != true {
		t.Fatalf("not reported as paused on battery: %v", got["detection_paused"])
	}
	n.SetBattery(20, true)
	if got := settings(); got["detection_paused"] != false {
		t.Fatalf("reported as paused while charging: %v", got["detection_paused"])
	}

	// The setting is kept in the settings file.
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Extras == nil || !saved.Extras.PauseOnBatteryOn() {
		t.Fatalf("pause on battery was not saved: %+v", saved.Extras)
	}

	// Turning it off while on battery clears both the setting and the pause.
	n.SetBattery(20, false)
	if w := do("PUT", "/api/aerie/settings/extras", `{"pause_on_battery":false}`); w.Code != http.StatusOK {
		t.Fatalf("put pause off: %d %s", w.Code, w.Body.String())
	}
	got = settings()
	if got["detection_paused"] != false || extras()["pause_on_battery"] != false {
		t.Fatalf("pause still on after turning it off: %v %v", got["detection_paused"], extras()["pause_on_battery"])
	}

	// An older payload without the key keeps it off.
	if w := do("PUT", "/api/aerie/settings/extras", `{"motion":true}`); w.Code != http.StatusOK {
		t.Fatalf("put older extras: %d %s", w.Code, w.Body.String())
	}
	if n.Extras().PauseOnBatteryOn() || extras()["pause_on_battery"] != false {
		t.Fatalf("older payload turned pause on: %+v", n.Extras())
	}
}
