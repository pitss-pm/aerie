package api

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/event"
	"aerie/internal/faces"
	"aerie/internal/node"
	"aerie/internal/track"
)

type facesFixture struct {
	t      *testing.T
	n      *node.Node
	h      http.Handler
	raw    []byte
	gray   []byte
	w, hgt int
}

func newFacesFixture(t *testing.T) *facesFixture {
	t.Helper()
	file := filepath.Join(t.TempDir(), "settings.yml")
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + file + "}\napi: {token: s3cret}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\", motion: {enabled: true}}, door: {url: \"rtsp://x/2\", motion: {enabled: true}}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	raw, err := os.ReadFile("../faces/testdata/sample.jpg")
	if err != nil {
		t.Fatal(err)
	}
	img, err := faces.DecodeImage(raw)
	if err != nil {
		t.Fatal(err)
	}
	gray, w, h := faces.GrayOf(img)
	return &facesFixture{t: t, n: n, h: s.Handler(), raw: raw, gray: gray, w: w, hgt: h}
}

func (f *facesFixture) do(method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer s3cret")
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	f.h.ServeHTTP(w, r)
	return w
}

func (f *facesFixture) startEvent(id, camera string, at time.Time) event.Event {
	return f.n.Events().Start(camera, track.Track{
		ID: id, Label: "motion", Start: at, Updated: at, Score: 0.8, TopScore: 0.8,
		Box: detect.Box{X1: 10, Y1: 10, X2: 110, Y2: 110},
	})
}

func decodeMap(t *testing.T, b []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("invalid JSON object: %v: %s", err, b)
	}
	return m
}

func three(v float64) string { return fmt.Sprintf("%.3f", v) }

func TestFacesAPI(t *testing.T) {
	f := newFacesFixture(t)
	now := time.Now().Truncate(time.Second)
	base := now.Add(-10 * time.Second)
	baseSec := float64(base.UnixMilli()) / 1000

	// Events: yard-1 on yard, door-1 on door (ended 5s later), and an extra
	// yard event with no faces that must not show up in the person's list.
	yard := f.startEvent("yard-1", "yard", base)
	door := f.startEvent("door-1", "door", base.Add(2*time.Second))
	f.startEvent("yard-2", "yard", base.Add(4*time.Second))
	if e, ok := f.n.Events().End(track.Track{ID: door.ID, Score: 0.8, TopScore: 0.8, Updated: base.Add(5 * time.Second)}); !ok || e.EndTime == nil {
		t.Fatalf("end door event: %+v ok=%v", e, ok)
	}

	m1 := f.n.ProcessFaces("yard", yard.ID, base, f.gray, f.w, f.hgt)
	if len(m1) != 1 {
		t.Fatalf("faces on yard-1: %+v", m1)
	}
	person := m1[0].PersonID
	if !strings.HasPrefix(person, "p_") || m1[0].Known || m1[0].Name != "" {
		t.Fatalf("first face: %+v", m1[0])
	}
	m2 := f.n.ProcessFaces("door", door.ID, base.Add(2*time.Second), f.gray, f.w, f.hgt)
	if len(m2) != 1 || m2[0].PersonID != person || m2[0].Score < 0.99 {
		t.Fatalf("same face on door-1 should match: %+v", m2)
	}

	// GET /api/aerie/faces lists the unknown cluster.
	w := f.do("GET", "/api/aerie/faces", "")
	if w.Code != http.StatusOK {
		t.Fatalf("list faces: %d %s", w.Code, w.Body.String())
	}
	list := decodeMap(t, w.Body.Bytes())
	people, ok := list["people"].([]any)
	if !ok || len(people) != 1 {
		t.Fatalf("people list: %s", w.Body.String())
	}
	p := people[0].(map[string]any)
	if p["id"] != person || p["name"] != "" || p["known"] != false ||
		p["face_count"] != float64(2) || p["event_count"] != float64(2) ||
		p["first_seen"] != baseSec || p["last_seen"] != baseSec+2 ||
		p["thumbnail_url"] != "/api/aerie/faces/"+person+"/thumbnail.jpg" {
		t.Fatalf("person summary: %#v", p)
	}
	if cams, ok := p["cameras"].([]any); !ok || len(cams) != 2 || cams[0] != "door" || cams[1] != "yard" {
		t.Fatalf("person cameras: %#v", p["cameras"])
	}

	// The event JSON carries the matched face.
	w = f.do("GET", "/api/events/yard-1", "")
	if w.Code != http.StatusOK {
		t.Fatalf("get event: %d %s", w.Code, w.Body.String())
	}
	ev := decodeMap(t, w.Body.Bytes())
	ef, ok := ev["faces"].([]any)
	if !ok || len(ef) != 1 {
		t.Fatalf("event faces: %s", w.Body.String())
	}
	face := ef[0].(map[string]any)
	if face["person_id"] != person || face["name"] != "" || face["known"] != false || face["score"].(float64) < 0.99 {
		t.Fatalf("event face: %#v", face)
	}
	// The extra yard event has no faces and omits the field.
	w = f.do("GET", "/api/events/yard-2", "")
	if strings.Contains(w.Body.String(), `"faces"`) {
		t.Fatalf("event without faces should omit faces: %s", w.Body.String())
	}

	// Event filtering by face combines with other filters, and summary
	// honours it too.
	idsOf := func(path string) []string {
		w := f.do("GET", path, "")
		if w.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		var list []struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil {
			t.Fatalf("%s: %v: %s", path, err, w.Body.String())
		}
		ids := make([]string, len(list))
		for i, e := range list {
			ids[i] = e.ID
		}
		return ids
	}
	if got := idsOf("/api/events?face=" + person); strings.Join(got, ",") != "door-1,yard-1" {
		t.Fatalf("events?face: %v", got)
	}
	if got := idsOf("/api/events?face=" + person + "&cameras=yard"); strings.Join(got, ",") != "yard-1" {
		t.Fatalf("events?face&cameras: %v", got)
	}
	if got := idsOf("/api/events?face=p_nobody"); len(got) != 0 {
		t.Fatalf("events?face unknown: %v", got)
	}
	w = f.do("GET", "/api/events/summary?face="+person, "")
	if w.Code != http.StatusOK {
		t.Fatalf("summary: %d %s", w.Code, w.Body.String())
	}
	var groups []struct {
		Camera string `json:"camera"`
		Count  int    `json:"count"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &groups); err != nil {
		t.Fatal(err)
	}
	total := 0
	cams := map[string]bool{}
	for _, g := range groups {
		total += g.Count
		cams[g.Camera] = true
	}
	if total != 2 || len(groups) != 2 || !cams["yard"] || !cams["door"] {
		t.Fatalf("summary?face: %s", w.Body.String())
	}
	w = f.do("GET", "/api/events/summary?face=p_nobody", "")
	if strings.TrimSpace(w.Body.String()) != "[]" {
		t.Fatalf("summary?face unknown: %s", w.Body.String())
	}

	// GET /api/aerie/faces/{id}: person, live cameras newest first, and
	// recordings newest first with stream URLs.
	w = f.do("GET", "/api/aerie/faces/"+person, "")
	if w.Code != http.StatusOK {
		t.Fatalf("get face: %d %s", w.Code, w.Body.String())
	}
	detail := decodeMap(t, w.Body.Bytes())
	dp := detail["person"].(map[string]any)
	if dp["id"] != person {
		t.Fatalf("detail person: %#v", dp)
	}
	live, ok := detail["live"].([]any)
	if !ok || len(live) != 2 {
		t.Fatalf("live: %#v", detail["live"])
	}
	l0 := live[0].(map[string]any)
	l1 := live[1].(map[string]any)
	if l0["camera"] != "door" || l0["last_seen"] != baseSec+2 || l0["event_id"] != "door-1" ||
		l0["thumbnail_url"] != "/api/aerie/faces/"+person+"/thumbnail.jpg" {
		t.Fatalf("live[0]: %#v", l0)
	}
	if l1["camera"] != "yard" || l1["last_seen"] != baseSec || l1["event_id"] != "yard-1" {
		t.Fatalf("live[1]: %#v", l1)
	}
	recs, ok := detail["recordings"].([]any)
	if !ok || len(recs) != 2 {
		t.Fatalf("recordings: %#v", detail["recordings"])
	}
	r0 := recs[0].(map[string]any)
	r1 := recs[1].(map[string]any)
	if r0["event_id"] != "door-1" || r0["camera"] != "door" || r0["label"] != "motion" ||
		r0["start_time"] != baseSec+2 || r0["end_time"] != baseSec+5 || r0["score"] != 0.8 {
		t.Fatalf("recording[0]: %#v", r0)
	}
	if r0["thumbnail_url"] != "/api/events/door-1/thumbnail.jpg" || r0["snapshot_url"] != "/api/events/door-1/snapshot.jpg" ||
		r0["clip_url"] != "/api/events/door-1/clip.mp4" {
		t.Fatalf("recording[0] urls: %#v", r0)
	}
	wantVOD0 := "/vod/door/start/" + three(baseSec+2-4) + "/end/" + three(baseSec+5+4) + "/index.m3u8"
	if r0["vod_url"] != wantVOD0 {
		t.Fatalf("recording[0] vod: %q, want %q", r0["vod_url"], wantVOD0)
	}
	if r1["event_id"] != "yard-1" || r1["end_time"] != nil || r1["start_time"] != baseSec || r1["score"] != 0.8 {
		t.Fatalf("recording[1]: %#v", r1)
	}
	wantVOD1 := "/vod/yard/start/" + three(baseSec-4) + "/end/" + three(baseSec+4) + "/index.m3u8"
	if r1["vod_url"] != wantVOD1 {
		t.Fatalf("recording[1] vod: %q, want %q", r1["vod_url"], wantVOD1)
	}

	// Thumbnail endpoint returns a JPEG crop.
	w = f.do("GET", "/api/aerie/faces/"+person+"/thumbnail.jpg", "")
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("thumbnail: %d %q", w.Code, w.Header().Get("Content-Type"))
	}
	img, err := jpeg.Decode(bytes.NewReader(w.Body.Bytes()))
	if err != nil {
		t.Fatalf("thumbnail is not JPEG: %v", err)
	}
	if b := img.Bounds(); b.Dx() != faces.ThumbnailSize || b.Dy() != faces.ThumbnailSize {
		t.Fatalf("thumbnail bounds: %v", b)
	}
	// Unknown ids are 404.
	if w = f.do("GET", "/api/aerie/faces/p_missing", ""); w.Code != http.StatusNotFound {
		t.Fatalf("missing face detail: %d", w.Code)
	}
	if w = f.do("GET", "/api/aerie/faces/p_missing/thumbnail.jpg", ""); w.Code != http.StatusNotFound {
		t.Fatalf("missing thumbnail: %d", w.Code)
	}

	// Enroll from a data URL image creates a known person with a thumbnail.
	dataURL := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(f.raw)
	body, _ := json.Marshal(map[string]string{"name": "  Alice  ", "image": dataURL})
	w = f.do("POST", "/api/aerie/faces", string(body))
	if w.Code != http.StatusOK {
		t.Fatalf("enroll: %d %s", w.Code, w.Body.String())
	}
	enrolled := decodeMap(t, w.Body.Bytes())["person"].(map[string]any)
	alice := enrolled["id"].(string)
	if !strings.HasPrefix(alice, "p_") || enrolled["name"] != "Alice" || enrolled["known"] != true ||
		enrolled["event_count"] != float64(0) || enrolled["thumbnail_url"] != "/api/aerie/faces/"+alice+"/thumbnail.jpg" {
		t.Fatalf("enrolled person: %#v", enrolled)
	}
	if cams, ok := enrolled["cameras"].([]any); !ok || len(cams) != 0 {
		t.Fatalf("enrolled cameras should be []: %#v", enrolled["cameras"])
	}
	if w = f.do("GET", "/api/aerie/faces/"+alice+"/thumbnail.jpg", ""); w.Code != http.StatusOK {
		t.Fatalf("enrolled thumbnail: %d", w.Code)
	}

	// Plain base64 (no data URL) works too.
	plain := base64.StdEncoding.EncodeToString(f.raw)
	body, _ = json.Marshal(map[string]string{"name": "Bob", "image": plain})
	if w = f.do("POST", "/api/aerie/faces", string(body)); w.Code != http.StatusOK {
		t.Fatalf("enroll plain base64: %d %s", w.Code, w.Body.String())
	}
	// Known people come first in the list, then unknown clusters.
	w = f.do("GET", "/api/aerie/faces", "")
	if !strings.Contains(w.Body.String(), `"name": "Alice"`) {
		t.Fatalf("list after enroll: %s", w.Body.String())
	}
	var afterEnroll struct {
		People []faces.PersonSummary `json:"people"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &afterEnroll); err != nil {
		t.Fatal(err)
	}
	if len(afterEnroll.People) != 3 || !afterEnroll.People[0].Known || !afterEnroll.People[1].Known || afterEnroll.People[2].ID != person {
		t.Fatalf("list order after enroll: %+v", afterEnroll.People)
	}

	// Invalid enroll requests are 400.
	var blank bytes.Buffer
	blankImg := image.NewGray(image.Rect(0, 0, 64, 64))
	for i := range blankImg.Pix {
		blankImg.Pix[i] = 120
	}
	if err := jpeg.Encode(&blank, blankImg, nil); err != nil {
		t.Fatal(err)
	}
	blankURL := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(blank.Bytes())
	for _, bad := range []map[string]string{
		{"name": "", "image": dataURL},
		{"name": "   ", "image": dataURL},
		{"name": "X", "image": "not base64 !!!"},
		{"name": "X", "image": base64.StdEncoding.EncodeToString([]byte("hello"))},
		{"name": "X", "image": blankURL},
		{"name": "X"},
	} {
		b, _ := json.Marshal(bad)
		if w = f.do("POST", "/api/aerie/faces", string(b)); w.Code != http.StatusBadRequest {
			t.Fatalf("invalid enroll %v: got %d %s, want 400", bad, w.Code, w.Body.String())
		}
	}

	// POST with face_id names that cluster (like PUT).
	body, _ = json.Marshal(map[string]string{"name": "  Renamed U1  ", "face_id": person})
	if w = f.do("POST", "/api/aerie/faces", string(body)); w.Code != http.StatusOK {
		t.Fatalf("enroll by face_id: %d %s", w.Code, w.Body.String())
	}
	renamed := decodeMap(t, w.Body.Bytes())["person"].(map[string]any)
	if renamed["id"] != person || renamed["name"] != "Renamed U1" || renamed["known"] != true {
		t.Fatalf("renamed by face_id: %#v", renamed)
	}
	// Events show the new name and known flag.
	w = f.do("GET", "/api/events/yard-1", "")
	ev = decodeMap(t, w.Body.Bytes())
	face = ev["faces"].([]any)[0].(map[string]any)
	if face["name"] != "Renamed U1" || face["known"] != true {
		t.Fatalf("event face after rename: %#v", face)
	}
	if w = f.do("POST", "/api/aerie/faces", `{"name":"Nope","face_id":"p_missing"}`); w.Code != http.StatusNotFound {
		t.Fatalf("face_id unknown: %d", w.Code)
	}
	if w = f.do("POST", "/api/aerie/faces", `{"name":"","face_id":"`+person+`"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("face_id blank name: %d", w.Code)
	}

	// PUT renames a cluster; blank names are 400 and unknown ids 404.
	w = f.do("PUT", "/api/aerie/faces/"+person, `{"name":"  Carol  "}`)
	if w.Code != http.StatusOK {
		t.Fatalf("rename: %d %s", w.Code, w.Body.String())
	}
	renamed = decodeMap(t, w.Body.Bytes())["person"].(map[string]any)
	if renamed["id"] != person || renamed["name"] != "Carol" || renamed["known"] != true {
		t.Fatalf("renamed: %#v", renamed)
	}
	w = f.do("GET", "/api/events/door-1", "")
	face = decodeMap(t, w.Body.Bytes())["faces"].([]any)[0].(map[string]any)
	if face["name"] != "Carol" || face["known"] != true {
		t.Fatalf("event face after PUT: %#v", face)
	}
	if w = f.do("PUT", "/api/aerie/faces/"+person, `{"name":"   "}`); w.Code != http.StatusBadRequest {
		t.Fatalf("blank rename: %d", w.Code)
	}
	if w = f.do("PUT", "/api/aerie/faces/p_missing", `{"name":"X"}`); w.Code != http.StatusNotFound {
		t.Fatalf("rename missing: %d", w.Code)
	}

	// DELETE removes the person, its observations and the event links.
	w = f.do("DELETE", "/api/aerie/faces/"+person, "")
	if w.Code != http.StatusOK {
		t.Fatalf("delete: %d %s", w.Code, w.Body.String())
	}
	if success, _ := decodeMap(t, w.Body.Bytes())["success"].(bool); !success {
		t.Fatalf("delete body: %s", w.Body.String())
	}
	if w = f.do("DELETE", "/api/aerie/faces/"+person, ""); w.Code != http.StatusNotFound {
		t.Fatalf("second delete: %d", w.Code)
	}
	if w = f.do("GET", "/api/aerie/faces/"+person, ""); w.Code != http.StatusNotFound {
		t.Fatalf("deleted person detail: %d", w.Code)
	}
	if w = f.do("GET", "/api/aerie/faces", ""); strings.Contains(w.Body.String(), person) {
		t.Fatalf("deleted person still listed: %s", w.Body.String())
	}
	for _, id := range []string{"yard-1", "door-1"} {
		w = f.do("GET", "/api/events/"+id, "")
		if strings.Contains(w.Body.String(), `"faces"`) {
			t.Fatalf("event %s still has faces after delete: %s", id, w.Body.String())
		}
	}
	if got := idsOf("/api/events?face=" + person); len(got) != 0 {
		t.Fatalf("deleted person still filters events: %v", got)
	}
	w = f.do("GET", "/api/aerie/people", "")
	if strings.Contains(w.Body.String(), person) {
		t.Fatalf("deleted person still counted: %s", w.Body.String())
	}
}

type peopleAPIReport struct {
	Enabled   bool    `json:"enabled"`
	UpdatedAt float64 `json:"updated_at"`
	Cameras   map[string]struct {
		Count  int `json:"count"`
		People []struct {
			ID           string  `json:"id"`
			Name         string  `json:"name"`
			Known        bool    `json:"known"`
			LastSeen     float64 `json:"last_seen"`
			ThumbnailURL string  `json:"thumbnail_url"`
		} `json:"people"`
	} `json:"cameras"`
	Groups map[string]struct {
		Cameras []string `json:"cameras"`
		Count   int      `json:"count"`
		People  []struct {
			ID           string  `json:"id"`
			Name         string  `json:"name"`
			Known        bool    `json:"known"`
			LastSeen     float64 `json:"last_seen"`
			ThumbnailURL string  `json:"thumbnail_url"`
		} `json:"people"`
	} `json:"groups"`
}

func (f *facesFixture) people() peopleAPIReport {
	f.t.Helper()
	w := f.do("GET", "/api/aerie/people", "")
	if w.Code != http.StatusOK {
		f.t.Fatalf("people: %d %s", w.Code, w.Body.String())
	}
	var rep peopleAPIReport
	if err := json.Unmarshal(w.Body.Bytes(), &rep); err != nil {
		f.t.Fatalf("people JSON: %v: %s", err, w.Body.String())
	}
	return rep
}

func TestPeopleAPICounterAndGroups(t *testing.T) {
	f := newFacesFixture(t)
	now := time.Now().Truncate(time.Second)
	at := now.Add(-10 * time.Second)
	atSec := float64(at.UnixMilli()) / 1000

	// Default: disabled, with empty objects for cameras and groups.
	rep := f.people()
	if rep.Enabled || rep.Cameras == nil || len(rep.Cameras) != 0 || rep.Groups == nil || len(rep.Groups) != 0 {
		t.Fatalf("default people report: %+v", rep)
	}
	if rep.UpdatedAt < float64(now.Add(-time.Minute).Unix()) || rep.UpdatedAt > float64(now.Add(time.Minute).Unix()) {
		t.Fatalf("updated_at is not a recent unix time: %v", rep.UpdatedAt)
	}
	w := f.do("GET", "/api/aerie/people", "")
	if !strings.Contains(w.Body.String(), `"cameras": {}`) || !strings.Contains(w.Body.String(), `"groups": {}`) {
		t.Fatalf("disabled JSON should use empty objects: %s", w.Body.String())
	}

	// Faces are observed while the counter is off.
	yard := f.startEvent("yard-1", "yard", at)
	door := f.startEvent("door-1", "door", at.Add(time.Second))
	m1 := f.n.ProcessFaces("yard", yard.ID, at, f.gray, f.w, f.hgt)
	m2 := f.n.ProcessFaces("door", door.ID, at.Add(time.Second), f.gray, f.w, f.hgt)
	if len(m1) != 1 || len(m2) != 1 || m1[0].PersonID != m2[0].PersonID {
		t.Fatalf("faces: %+v %+v", m1, m2)
	}
	person := m1[0].PersonID
	if rep := f.people(); rep.Enabled || len(rep.Cameras) != 0 {
		t.Fatalf("counter counted while disabled: %+v", rep)
	}

	// Enabling shows the same person on both cameras and once in the group.
	w = f.do("PUT", "/api/aerie/settings/extras", `{"people":true,"groups":{"outside":["yard","door"],"solo":["yard"],"empty":[]}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("enable people: %d %s", w.Code, w.Body.String())
	}
	rep = f.people()
	if !rep.Enabled || rep.UpdatedAt == 0 {
		t.Fatalf("enabled report: %+v", rep)
	}
	for _, cam := range []string{"yard", "door"} {
		c, ok := rep.Cameras[cam]
		if !ok || c.Count != 1 || len(c.People) != 1 || c.People[0].ID != person || c.People[0].Known ||
			c.People[0].Name != "" || c.People[0].ThumbnailURL != "/api/aerie/faces/"+person+"/thumbnail.jpg" {
			t.Fatalf("camera %s: %+v (ok=%v)", cam, c, ok)
		}
	}
	if got := rep.Cameras["yard"].People[0].LastSeen; got != atSec {
		t.Fatalf("yard last_seen %v, want %v", got, atSec)
	}
	if got := rep.Cameras["door"].People[0].LastSeen; got != atSec+1 {
		t.Fatalf("door last_seen %v, want %v", got, atSec+1)
	}
	outside := rep.Groups["outside"]
	if outside.Count != 1 || len(outside.People) != 1 || outside.People[0].ID != person ||
		strings.Join(outside.Cameras, ",") != "yard,door" {
		t.Fatalf("outside group: %+v", outside)
	}
	if solo, ok := rep.Groups["solo"]; !ok || solo.Count != 1 || strings.Join(solo.Cameras, ",") != "yard" {
		t.Fatalf("solo group: %+v (ok=%v)", solo, ok)
	}
	empty, ok := rep.Groups["empty"]
	if !ok || empty.Count != 0 || empty.Cameras == nil || len(empty.Cameras) != 0 || empty.People == nil || len(empty.People) != 0 {
		t.Fatalf("empty group: %+v (ok=%v)", empty, ok)
	}

	// A shorter window expires the observations; a longer one brings them
	// back while they are recent.
	w = f.do("PUT", "/api/aerie/settings/extras", `{"people":true,"groups":{"outside":["yard","door"],"solo":["yard"],"empty":[]},"sensitivity":{"people_window_seconds":1}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("short window: %d %s", w.Code, w.Body.String())
	}
	rep = f.people()
	if rep.Cameras["yard"].Count != 0 || rep.Cameras["door"].Count != 0 || rep.Groups["outside"].Count != 0 ||
		rep.Groups["solo"].Count != 0 || len(rep.Cameras["yard"].People) != 0 {
		t.Fatalf("short window counts: %+v", rep)
	}
	w = f.do("PUT", "/api/aerie/settings/extras", `{"people":true,"groups":{"outside":["yard","door"],"solo":["yard"],"empty":[]},"sensitivity":{"people_window_seconds":60}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("long window: %d %s", w.Code, w.Body.String())
	}
	rep = f.people()
	if rep.Cameras["yard"].Count != 1 || rep.Groups["outside"].Count != 1 {
		t.Fatalf("long window counts: %+v", rep)
	}

	// Switching the counter off hides counts but keeps group settings.
	w = f.do("PUT", "/api/aerie/settings/extras", `{"people":false,"groups":{"outside":["yard","door"],"solo":["yard"],"empty":[]}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("disable people: %d %s", w.Code, w.Body.String())
	}
	rep = f.people()
	if rep.Enabled || len(rep.Cameras) != 0 || len(rep.Groups) != 0 {
		t.Fatalf("disabled again: %+v", rep)
	}
	settings := decodeMap(t, f.do("GET", "/api/aerie/settings", "").Body.Bytes())
	ex := settings["extras"].(map[string]any)
	if ex["people"] != false {
		t.Fatalf("settings people after disable: %v", ex["people"])
	}
	groups := ex["groups"].(map[string]any)
	if len(groups) != 3 {
		t.Fatalf("groups should survive while off: %#v", groups)
	}
}

// Face library and people routes use the same API auth as the rest.
func TestFacesRoutesRequireAuth(t *testing.T) {
	f := newFacesFixture(t)
	for _, tc := range []struct{ method, path, body string }{
		{"GET", "/api/aerie/faces", ""},
		{"POST", "/api/aerie/faces", `{"name":"X"}`},
		{"GET", "/api/aerie/faces/p_x", ""},
		{"PUT", "/api/aerie/faces/p_x", `{"name":"X"}`},
		{"DELETE", "/api/aerie/faces/p_x", ""},
		{"GET", "/api/aerie/faces/p_x/thumbnail.jpg", ""},
		{"GET", "/api/aerie/people", ""},
	} {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		if tc.body != "" {
			r.Header.Set("Content-Type", "application/json")
		}
		w := httptest.NewRecorder()
		f.h.ServeHTTP(w, r)
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s without token: %d, want 401", tc.method, tc.path, w.Code)
		}
	}
}
