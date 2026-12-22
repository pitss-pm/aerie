package event

import (
	"fmt"
	"sync"
	"testing"
	"time"

	"aerie/internal/detect"
	"aerie/internal/track"
)

// testBase is recent, so the store's age limit does not drop these events.
var testBase = time.Now().Add(-time.Minute)

func trk(id, label string, sec float64, b detect.Box, score float64) track.Track {
	at := testBase.Add(time.Duration(sec * float64(time.Second)))
	return track.Track{ID: id, Label: label, Box: b, Score: score, TopScore: score, Start: at, Updated: at}
}

// nowAt is a clock half a minute after the times trk makes, so that the
// hour-long retention does not drop them as the real date moves on.
func nowAt() time.Time { return time.Date(2026, 12, 21, 12, 0, 30, 0, time.UTC) }

func TestLifecycle(t *testing.T) {
	s := New(10, time.Hour)
	s.now = nowAt
	msgs, cancel := s.Subscribe()
	defer cancel()
	tr := trk("a", "person", 0, detect.Box{X1: 10, Y1: 10, X2: 20, Y2: 30}, 0.5)
	e := s.Start("yard", tr)
	if e.Camera != "yard" || e.StartTime == 0 || e.EndTime != nil || e.Box != [4]int{10, 10, 20, 30} || e.Area != 200 {
		t.Fatalf("%+v", e)
	}
	tr.Score, tr.TopScore, tr.Zones, tr.Stationary = 0.7, 0.9, []string{"drive"}, true
	if e, ok := s.Update(tr); !ok || e.Score != 0.7 || e.TopScore != 0.9 || !e.Stationary || len(e.EnteredZones) != 1 {
		t.Fatalf("%+v %v", e, ok)
	}
	tr.Zones = []string{"drive", "street"}
	s.Update(tr)
	tr.Updated = tr.Start.Add(5 * time.Second)
	e, ok := s.End(tr)
	if !ok || e.EndTime == nil || *e.EndTime != float64(tr.Updated.UnixMilli())/1000 || len(e.EnteredZones) != 2 {
		t.Fatalf("%+v %v", e, ok)
	}
	if _, ok := s.End(tr); !ok {
		t.Fatal("ending twice is fine")
	}
	if _, ok := s.Update(trk("nope", "person", 0, detect.Box{}, 0)); ok {
		t.Fatal("unknown track updated")
	}
	for _, want := range []Kind{Created, Update, Update, Ended, Ended} {
		select {
		case m := <-msgs:
			if m.Type != want {
				t.Fatalf("message %v, want %v", m.Type, want)
			}
		default:
			t.Fatalf("no message, want %v", want)
		}
	}
}

func TestListAndFilter(t *testing.T) {
	s := New(10, time.Hour)
	s.now = nowAt
	for i, c := range []struct{ cam, label string }{{"yard", "person"}, {"door", "car"}, {"yard", "car"}} {
		tr := trk(string(rune('a'+i)), c.label, float64(i), detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}, 0.8)
		e := s.Start(c.cam, tr)
		if i == 2 {
			s.Update(track.Track{ID: e.ID, Zones: []string{"street"}})
		}
	}
	if l := s.List(Filter{}); len(l) != 3 || l[0].Camera != "yard" || l[2].Camera != "yard" {
		t.Fatalf("not newest first: %+v", l)
	}
	if l := s.List(Filter{Cameras: []string{"yard"}}); len(l) != 2 {
		t.Fatalf("%d in yard", len(l))
	}
	if l := s.List(Filter{Labels: []string{"car"}, Limit: 1}); len(l) != 1 || l[0].Label != "car" {
		t.Fatalf("%+v", l)
	}
	if l := s.List(Filter{Zones: []string{"street"}}); len(l) != 1 || l[0].EnteredZones[0] != "street" {
		t.Fatalf("%+v", l)
	}
	if l := s.List(Filter{After: l3start}); len(l) != 1 {
		t.Fatalf("%d after", len(l))
	}
}

// l3start is the start time of the third event in TestListAndFilter.
var l3start = float64(testBase.Add(2*time.Second).UnixMilli()) / 1000

func TestRetention(t *testing.T) {
	s := New(2, time.Hour)
	for i := range 4 {
		s.now = func() time.Time { return time.Date(2026, 12, 21, 12, 0, int(i), 0, time.UTC) }
		tr := trk(string(rune('a'+i)), "person", float64(i), detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}, 0.5)
		tr.Start = s.now()
		s.Start("yard", tr)
	}
	if l := s.List(Filter{}); len(l) != 2 || l[0].ID != "d" || l[1].ID != "c" {
		t.Fatalf("%+v", l)
	}

	// Events older than the ttl go too.
	s = New(10, time.Minute)
	s.now = func() time.Time { return time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC) }
	old := trk("old", "person", 0, detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}, 0.5)
	old.Start = s.now().Add(-2 * time.Minute)
	s.Start("yard", old)
	fresh := trk("fresh", "person", 0, detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}, 0.5)
	fresh.Start = s.now()
	s.Start("yard", fresh)
	if s.Len() != 1 {
		t.Fatalf("%d events", s.Len())
	}
}

func TestPicturesClipAndDelete(t *testing.T) {
	s := New(10, time.Hour)
	s.now = nowAt
	e := s.Start("yard", trk("a", "person", 0, detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}, 0.5))
	s.SetPicture(e.ID, []byte("thumb"), []byte("snap"))
	start, end := time.Unix(100, 0), time.Unix(200, 0)
	s.SetClip(e.ID, true, start, end)
	got, _ := s.Get(e.ID)
	if string(got.Thumbnail) != "thumb" || string(got.Snapshot) != "snap" || !got.HasSnapshot || !got.HasClip || !got.ClipStart.Equal(start) || !got.ClipEnd.Equal(end) {
		t.Fatalf("%+v", got)
	}
	if !s.Delete(e.ID) || s.Delete(e.ID) {
		t.Fatal("delete")
	}
	if _, ok := s.Get(e.ID); ok {
		t.Fatal("still there")
	}
}

// Filter edges are inclusive: an event starting exactly at After or Before is
// kept, as the comment on Filter says.
func TestFilterEdgesAreInclusive(t *testing.T) {
	s := New(10, 0)
	var edge float64
	for i := 1; i <= 3; i++ {
		e := s.Start("yard", trk(string(rune('a'+i)), "person", float64(i), detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}, 0.5))
		if i == 2 {
			edge = e.StartTime
		}
	}
	if l := s.List(Filter{After: edge}); len(l) != 2 {
		t.Fatalf("After the edge: %d events, want the edge and the one after", len(l))
	}
	if l := s.List(Filter{Before: edge}); len(l) != 2 {
		t.Fatalf("Before the edge: %d events, want the one before and the edge", len(l))
	}
	if l := s.List(Filter{After: edge, Before: edge}); len(l) != 1 {
		t.Fatalf("both edges: %d events, want just the edge", len(l))
	}
	// Just past the edge the edge itself is out.
	if l := s.List(Filter{After: edge + 0.001}); len(l) != 1 {
		t.Fatalf("after the edge: %d events", len(l))
	}
	if l := s.List(Filter{Before: edge - 0.001}); len(l) != 1 {
		t.Fatalf("before the edge: %d events", len(l))
	}
}

// ListPage filters, sorts and pages events, and counts every match.
func TestListPageAndServerFilters(t *testing.T) {
	s := New(10, 0)
	s.now = nowAt
	box := detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 10}
	// Four events with distinct cameras, labels, scores and sub-labels.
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
		tr := trk(sp.id, sp.label, float64(i), box, sp.score)
		s.Start(sp.cam, tr)
		if sp.sub != "" {
			s.SetSubLabel(sp.id, sp.sub)
		}
		if sp.id == "a" {
			s.SetPicture(sp.id, []byte("t"), []byte("s"))
			s.SetClip(sp.id, true, time.Unix(0, 0), time.Unix(1, 0))
		}
	}
	ids := func(ev []Event) []string {
		out := make([]string, len(ev))
		for i, e := range ev {
			out[i] = e.ID
		}
		return out
	}
	eq := func(got, want []string) {
		t.Helper()
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Fatalf("got %v, want %v", got, want)
		}
	}

	list, total := s.ListPage(Filter{})
	if total != 4 || len(list) != 4 {
		t.Fatalf("%d of %d events", len(list), total)
	}
	// Default order is newest first.
	eq(ids(list), []string{"d", "c", "b", "a"})

	min := 0.7
	max := 0.95
	list, total = s.ListPage(Filter{MinScore: &min, MaxScore: &max})
	eq(ids(list), []string{"c", "b"})
	if total != 2 {
		t.Fatalf("total %d", total)
	}

	list, _ = s.ListPage(Filter{SubLabels: []string{"adult", "puppy"}})
	eq(ids(list), []string{"d", "a"})

	yes, no := true, false
	list, _ = s.ListPage(Filter{HasClip: &yes})
	eq(ids(list), []string{"a"})
	list, _ = s.ListPage(Filter{HasSnapshot: &yes})
	eq(ids(list), []string{"a"})
	list, _ = s.ListPage(Filter{HasClip: &no, Cameras: []string{"yard"}})
	eq(ids(list), []string{"d", "c"})

	// Sorts: score, camera, label with a stable newest-first tiebreak.
	list, _ = s.ListPage(Filter{SortField: "score", SortOrder: "desc"})
	eq(ids(list), []string{"b", "c", "a", "d"})
	list, _ = s.ListPage(Filter{SortField: "score", SortOrder: "asc"})
	eq(ids(list), []string{"d", "a", "c", "b"})
	list, _ = s.ListPage(Filter{SortField: "camera", SortOrder: "asc"})
	eq(ids(list), []string{"b", "d", "c", "a"})
	list, _ = s.ListPage(Filter{SortField: "camera"})
	eq(ids(list), []string{"b", "d", "c", "a"})
	list, _ = s.ListPage(Filter{SortField: "label", SortOrder: "asc"})
	eq(ids(list), []string{"b", "d", "a", "c"})
	list, _ = s.ListPage(Filter{SortField: "label", SortOrder: "desc"})
	eq(ids(list), []string{"c", "a", "d", "b"})

	// Paging keeps the total of all matches and stops at the end.
	list, total = s.ListPage(Filter{Limit: 2})
	eq(ids(list), []string{"d", "c"})
	if total != 4 {
		t.Fatalf("total %d", total)
	}
	list, total = s.ListPage(Filter{Limit: 2, Offset: 2})
	eq(ids(list), []string{"b", "a"})
	if total != 4 {
		t.Fatalf("total %d", total)
	}
	list, total = s.ListPage(Filter{Limit: 2, Offset: 9})
	if len(list) != 0 || total != 4 {
		t.Fatalf("past the end: %d of %d", len(list), total)
	}
	// Offset after sorting and filtering pages the sorted result.
	list, total = s.ListPage(Filter{SortField: "score", SortOrder: "desc", Limit: 2, Offset: 1})
	eq(ids(list), []string{"c", "a"})
	if total != 4 {
		t.Fatalf("total %d", total)
	}
}

// Faces are merged per person keeping the best score and strongest first;
// old copies stay unchanged, renaming updates them and deleting removes them.
func TestFacesOnEvents(t *testing.T) {
	s := New(10, 24*time.Hour)
	s.now = func() time.Time { return testBase.Add(time.Minute) }
	s.Start("yard", trk("e1", "motion", 0, detect.Box{X1: 1, Y1: 1, X2: 9, Y2: 9}, 0.5))
	s.Start("door", trk("e2", "motion", 1, detect.Box{X1: 1, Y1: 1, X2: 9, Y2: 9}, 0.5))

	before, _ := s.Get("e1")
	if len(before.Faces) != 0 {
		t.Fatalf("new event has faces: %+v", before.Faces)
	}
	if !s.MergeFaces("e1", []Face{{PersonID: "p_a", Score: 0.75}, {PersonID: "p_b", Score: 0.9}}) {
		t.Fatal("merge failed")
	}
	// Lower score does not replace the best; name/known still refresh.
	s.MergeFaces("e1", []Face{{PersonID: "p_a", Name: "Alice", Known: true, Score: 0.6}})
	s.MergeFaces("e2", []Face{{PersonID: "p_b", Score: 0.8}})
	e, _ := s.Get("e1")
	if len(e.Faces) != 2 || e.Faces[0].PersonID != "p_b" || e.Faces[0].Score != 0.9 ||
		e.Faces[1].PersonID != "p_a" || e.Faces[1].Score != 0.75 || e.Faces[1].Name != "Alice" || !e.Faces[1].Known {
		t.Fatalf("merged faces: %+v", e.Faces)
	}
	if len(before.Faces) != 0 {
		t.Fatalf("earlier copy changed: %+v", before.Faces)
	}
	if s.MergeFaces("missing", []Face{{PersonID: "p_a"}}) {
		t.Fatal("merge on missing event succeeded")
	}

	// Face filters combine with the other filters.
	ids := func(f Filter) string {
		var out string
		for _, e := range s.List(f) {
			out += e.ID
		}
		return out
	}
	if got := ids(Filter{Face: "p_a"}); got != "e1" {
		t.Fatalf("face filter p_a: %q", got)
	}
	if got := ids(Filter{Face: "p_b"}); got != "e2e1" {
		t.Fatalf("face filter p_b: %q", got)
	}
	if got := ids(Filter{Face: "p_b", Cameras: []string{"door"}}); got != "e2" {
		t.Fatalf("face + camera filter: %q", got)
	}
	if got := ids(Filter{Face: "p_none"}); got != "" {
		t.Fatalf("unknown face filter: %q", got)
	}

	s.RenamePerson("p_b", "Bob", true)
	e2, _ := s.Get("e2")
	if len(e2.Faces) != 1 || e2.Faces[0].Name != "Bob" || !e2.Faces[0].Known {
		t.Fatalf("rename on events: %+v", e2.Faces)
	}
	s.RemovePerson("p_b")
	if e, _ := s.Get("e1"); len(e.Faces) != 1 || e.Faces[0].PersonID != "p_a" {
		t.Fatalf("remove from e1: %+v", e.Faces)
	}
	if e, _ := s.Get("e2"); len(e.Faces) != 0 || e.Faces != nil {
		t.Fatalf("remove from e2 should clear faces: %+v", e.Faces)
	}
}

// Merging two library entries into one moves a person's face on every event,
// keeping the better score and the strongest-first order.
func TestMergePersonOnEvents(t *testing.T) {
	s := New(10, 24*time.Hour)
	s.now = func() time.Time { return testBase.Add(time.Minute) }
	s.Start("yard", trk("e1", "motion", 0, detect.Box{X1: 1, Y1: 1, X2: 9, Y2: 9}, 0.5))
	s.Start("door", trk("e2", "motion", 1, detect.Box{X1: 1, Y1: 1, X2: 9, Y2: 9}, 0.5))
	s.Start("gate", trk("e3", "motion", 2, detect.Box{X1: 1, Y1: 1, X2: 9, Y2: 9}, 0.5))
	s.MergeFaces("e1", []Face{
		{PersonID: "p_from", Score: 0.5},
		{PersonID: "p_x", Score: 0.8},
		{PersonID: "p_y", Score: 0.95},
	})
	s.MergeFaces("e2", []Face{{PersonID: "p_from", Score: 0.9}})
	s.MergeFaces("e3", []Face{{PersonID: "p_other", Score: 0.7}})

	before := s.Changes()
	s.MergePerson("p_from", "p_x", "Alice", true)
	if got := s.Changes() - before; got != 2 {
		t.Fatalf("changed %d events, want 2", got)
	}

	// The duplicate keeps the better score and stays strongest first.
	e, _ := s.Get("e1")
	if len(e.Faces) != 2 || e.Faces[0].PersonID != "p_y" || e.Faces[0].Score != 0.95 ||
		e.Faces[1].PersonID != "p_x" || e.Faces[1].Score != 0.8 || e.Faces[1].Name != "Alice" || !e.Faces[1].Known {
		t.Fatalf("e1 faces: %+v", e.Faces)
	}
	// A lone face is repointed and takes the merged name.
	e, _ = s.Get("e2")
	if len(e.Faces) != 1 || e.Faces[0].PersonID != "p_x" || e.Faces[0].Score != 0.9 ||
		e.Faces[0].Name != "Alice" || !e.Faces[0].Known {
		t.Fatalf("e2 faces: %+v", e.Faces)
	}
	// Events without the merged-away person are untouched.
	e, _ = s.Get("e3")
	if len(e.Faces) != 1 || e.Faces[0].PersonID != "p_other" || e.Faces[0].Name != "" || e.Faces[0].Known {
		t.Fatalf("e3 faces: %+v", e.Faces)
	}
}

// Every method may run at once on different events; the race detector checks
// that the locking is complete.
func TestConcurrentAccess(t *testing.T) {
	s := New(500, 0)
	base := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return base }
	const workers, rounds = 8, 50
	var wg sync.WaitGroup
	for w := range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range rounds {
				id := fmt.Sprintf("w%d-%d", w, i)
				start := base.Add(time.Duration(i) * time.Millisecond)
				tr := track.Track{ID: id, Label: "person", Start: start, Updated: start,
					Box: detect.Box{X1: w, Y1: i, X2: w + 10, Y2: i + 20}, Score: 0.5, TopScore: 0.5}
				s.Start("cam", tr)
				tr.Box = detect.Box{X1: w + 1, Y1: i + 1, X2: w + 11, Y2: i + 21}
				tr.Zones = []string{"zone"}
				s.Update(tr)
				_ = s.List(Filter{Cameras: []string{"cam"}, Limit: 10})
				_, _ = s.Get(id)
				s.End(tr)
				if i%3 == 0 {
					s.Delete(id)
				}
				_ = s.Len()
			}
		}()
	}
	wg.Wait()
}
