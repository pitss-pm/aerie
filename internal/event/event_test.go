package event

import (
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

func TestLifecycle(t *testing.T) {
	s := New(10, time.Hour)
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
