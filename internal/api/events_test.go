package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/node"
	"aerie/internal/nvr"
	"aerie/internal/track"
	"aerie/internal/upload"
)

// eventsAPI seeds a node with four events and returns its handler.
func eventsAPI(t *testing.T) (*node.Node, http.Handler, time.Time) {
	t.Helper()
	cfg, err := config.Parse([]byte("node: {id: n}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	fc, err := nvr.Parse([]byte(`
cameras:
  yard:
    ffmpeg:
      inputs: [{path: 'rtsp://192.0.2.1/a', roles: [record]}]
  door:
    ffmpeg:
      inputs: [{path: 'rtsp://192.0.2.1/b', roles: [record]}]
camera_groups:
  outside:
    cameras: [yard, door]
`))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableNVR(fc, "", slog.New(slog.DiscardHandler))
	base := time.Now().Add(-2 * time.Hour).Truncate(time.Second)
	box := detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}
	specs := []struct {
		id, cam, label, sub string
		score               float64
	}{
		{"a", "yard", "person", "adult", 0.60},
		{"b", "door", "car", "", 0.95},
		{"c", "yard", "person", "child", 0.80},
		{"d", "yard", "dog", "puppy", 0.40},
	}
	for i, sp := range specs {
		at := base.Add(time.Duration(i) * time.Minute)
		n.Events().Start(sp.cam, track.Track{ID: sp.id, Label: sp.label, Start: at, Updated: at,
			Score: sp.score, TopScore: sp.score, Box: box})
		if sp.sub != "" {
			n.Events().SetSubLabel(sp.id, sp.sub)
		}
	}
	n.Events().SetPicture("a", []byte("thumb"), []byte("snap"))
	n.Events().SetClip("a", true, base, base.Add(10*time.Second))
	return n, s.Handler(), base
}

func getEvents(t *testing.T, h http.Handler, path string) (*http.Response, []string) {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
	r := w.Result()
	body, _ := io.ReadAll(r.Body)
	if r.StatusCode != 200 {
		t.Fatalf("%s: %d %s", path, r.StatusCode, body)
	}
	var list []struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(body, &list); err != nil {
		t.Fatalf("%s: %v: %s", path, err, body)
	}
	ids := make([]string, len(list))
	for i, e := range list {
		ids[i] = e.ID
	}
	return r, ids
}

func sameIDs(t *testing.T, what string, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: got %v, want %v", what, got, want)
	}
	for i := range got {
		if got[i] != want[i] {
			t.Fatalf("%s: got %v, want %v", what, got, want)
		}
	}
}

func TestEventsAPIFiltersSortAndPaging(t *testing.T) {
	_, h, base := eventsAPI(t)

	r, ids := getEvents(t, h, "/api/events")
	sameIDs(t, "default order", ids, "d", "c", "b", "a")
	if got := r.Header.Get("X-Total-Count"); got != "4" {
		t.Fatalf("total header %q", got)
	}

	// Score range, sub-labels and media flags filter on the server.
	_, ids = getEvents(t, h, "/api/events?min_score=0.7&max_score=0.95")
	sameIDs(t, "score range", ids, "c", "b")
	_, ids = getEvents(t, h, "/api/events?max_score=0.5")
	sameIDs(t, "max score only", ids, "d")
	_, ids = getEvents(t, h, "/api/events?sub_labels=adult,puppy")
	sameIDs(t, "sub_labels", ids, "d", "a")
	_, ids = getEvents(t, h, "/api/events?sub_label=child")
	sameIDs(t, "sub_label alias", ids, "c")
	_, ids = getEvents(t, h, "/api/events?has_clip=1")
	sameIDs(t, "has_clip", ids, "a")
	_, ids = getEvents(t, h, "/api/events?has_snapshot=true&cameras=yard")
	sameIDs(t, "has_snapshot", ids, "a")
	_, ids = getEvents(t, h, "/api/events?has_clip=0&labels=person")
	sameIDs(t, "no clip", ids, "c")

	// Sorting happens before paging.
	_, ids = getEvents(t, h, "/api/events?sort=score:desc")
	sameIDs(t, "score desc", ids, "b", "c", "a", "d")
	_, ids = getEvents(t, h, "/api/events?sort=score:asc")
	sameIDs(t, "score asc", ids, "d", "a", "c", "b")
	_, ids = getEvents(t, h, "/api/events?sort=camera:asc&limit=2")
	sameIDs(t, "camera asc page 1", ids, "b", "d")
	_, ids = getEvents(t, h, "/api/events?sort=camera:asc&limit=2&offset=2")
	sameIDs(t, "camera asc page 2", ids, "c", "a")
	r, ids = getEvents(t, h, "/api/events?limit=2&offset=1")
	sameIDs(t, "offset", ids, "c", "b")
	if r.Header.Get("X-Total-Count") != "4" || r.Header.Get("X-Offset") != "1" || r.Header.Get("X-Limit") != "2" {
		t.Fatalf("paging headers: %v", r.Header)
	}
	// A bad sort falls back to the newest first; a value past the end is empty.
	_, ids = getEvents(t, h, "/api/events?sort=bogus")
	sameIDs(t, "bad sort", ids, "d", "c", "b", "a")
	r, ids = getEvents(t, h, "/api/events?offset=99")
	if len(ids) != 0 || r.Header.Get("X-Total-Count") != "4" {
		t.Fatalf("past end: %v total %s", ids, r.Header.Get("X-Total-Count"))
	}

	// Camera groups expand to their cameras; an unknown group matches nothing.
	_, ids = getEvents(t, h, "/api/events?group=outside")
	sameIDs(t, "group", ids, "d", "c", "b", "a")
	_, ids = getEvents(t, h, "/api/events?groups=outside&labels=dog")
	sameIDs(t, "group + label", ids, "d")
	r, ids = getEvents(t, h, "/api/events?group=nope")
	if len(ids) != 0 || r.Header.Get("X-Total-Count") != "0" {
		t.Fatalf("unknown group: %v total %s", ids, r.Header.Get("X-Total-Count"))
	}

	// After/before stay inclusive.
	after := base.Add(1 * time.Minute).Unix()
	before := base.Add(2 * time.Minute).Unix()
	_, ids = getEvents(t, h, "/api/events?after="+strconv.FormatInt(after, 10)+"&before="+strconv.FormatInt(before, 10))
	sameIDs(t, "time window", ids, "c", "b")
}

func TestEventsSummaryFiltersAndSubLabels(t *testing.T) {
	n, h, base := eventsAPI(t)
	_ = n

	// The summary honours the same filters as the list, including cameras.
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/events/summary?timezone=UTC&cameras=yard", nil))
	if w.Code != 200 {
		t.Fatalf("summary: %d %s", w.Code, w.Body.String())
	}
	var groups []struct {
		Camera string `json:"camera"`
		Day    string `json:"day"`
		Count  int    `json:"count"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &groups); err != nil {
		t.Fatal(err)
	}
	total := 0
	for _, g := range groups {
		if g.Camera != "yard" {
			t.Fatalf("summary kept %s: %+v", g.Camera, groups)
		}
		total += g.Count
	}
	if total != 3 {
		t.Fatalf("yard events in summary: %d, want 3", total)
	}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/events/summary?timezone=UTC&min_score=0.9&after="+strconv.FormatInt(base.Unix(), 10), nil))
	groups = nil
	if err := json.Unmarshal(w.Body.Bytes(), &groups); err != nil {
		t.Fatal(err)
	}
	total = 0
	for _, g := range groups {
		total += g.Count
	}
	if total != 1 {
		t.Fatalf("min_score summary: %d, want 1", total)
	}

	// /api/sub_labels lists what the kept events carry.
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/sub_labels", nil))
	if w.Code != 200 {
		t.Fatalf("sub_labels: %d %s", w.Code, w.Body.String())
	}
	var subs []string
	if err := json.Unmarshal(w.Body.Bytes(), &subs); err != nil {
		t.Fatal(err)
	}
	sameIDs(t, "sub_labels", subs, "adult", "child", "puppy")
}

func TestRecordingsSummaryFiltersByGroup(t *testing.T) {
	n, h, _ := eventsAPI(t)
	day1 := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	day2 := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	n.Archive().Add(upload.Object{Camera: "yard", Start: day1, End: day1.Add(time.Minute), Size: 100, Ref: "yard-1"})
	n.Archive().Add(upload.Object{Camera: "door", Start: day2, End: day2.Add(time.Minute), Size: 100, Ref: "door-1"})

	get := func(path string) map[string]bool {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		var days map[string]bool
		if err := json.Unmarshal(w.Body.Bytes(), &days); err != nil {
			t.Fatalf("%s: %v: %s", path, err, w.Body.String())
		}
		return days
	}

	// Without filters every camera counts.
	all := get("/api/recordings/summary?timezone=UTC")
	if !all["2026-12-20"] || !all["2026-12-19"] || len(all) != 2 {
		t.Fatalf("all recording days = %v", all)
	}
	// A camera filter keeps only that camera.
	onlyDoor := get("/api/recordings/summary?timezone=UTC&cameras=door")
	if onlyDoor["2026-12-20"] || !onlyDoor["2026-12-19"] || len(onlyDoor) != 1 {
		t.Fatalf("door recording days = %v", onlyDoor)
	}
	// A group expands to its cameras.
	group := get("/api/recordings/summary?timezone=UTC&groups=outside")
	if !group["2026-12-20"] || !group["2026-12-19"] {
		t.Fatalf("group recording days = %v", group)
	}
	// Cameras and groups together intersect.
	both := get("/api/recordings/summary?timezone=UTC&groups=outside&cameras=door")
	if both["2026-12-20"] || !both["2026-12-19"] || len(both) != 1 {
		t.Fatalf("group+camera recording days = %v", both)
	}
	// An unknown group matches no recordings, alone or with cameras.
	if got := get("/api/recordings/summary?timezone=UTC&groups=nope"); len(got) != 0 {
		t.Fatalf("unknown group recording days = %v", got)
	}
	if got := get("/api/recordings/summary?timezone=UTC&groups=nope&cameras=door"); len(got) != 0 {
		t.Fatalf("unknown group+camera recording days = %v", got)
	}
}
