package event

import (
	"testing"
	"time"

	"aerie/internal/detect"
	"aerie/internal/track"
)

func coveredTrack(id, label string, start, end time.Time) track.Track {
	return track.Track{ID: id, Label: label, Box: detect.Box{X1: 1, Y1: 2, X2: 11, Y2: 22},
		Score: 0.5, TopScore: 0.5, Start: start, Updated: end}
}

// OnCovered is asked whenever an event is handed out: has_clip follows the
// recordings, which arrive and are deleted while the event stays.
func TestOnCoveredDecidesHasClipAtReadTime(t *testing.T) {
	base := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	now := base.Add(time.Minute)
	s := New(10, 0)
	s.now = func() time.Time { return now }

	var covered bool
	type ask struct {
		camera   string
		from, to time.Time
	}
	var asked []ask
	s.OnCovered(func(camera string, from, to time.Time) bool {
		asked = append(asked, ask{camera, from, to})
		return covered
	})

	ended := coveredTrack("ended", "person", base, base.Add(5*time.Second))
	s.Start("yard", ended)
	s.End(ended)
	live := coveredTrack("live", "car", base.Add(10*time.Second), base.Add(10*time.Second))
	s.Start("door", live)
	asked = nil

	e, _ := s.Get("ended")
	if e.HasClip {
		t.Fatal("has_clip without covered recordings")
	}
	if len(asked) != 1 || asked[0].camera != "yard" || !asked[0].from.Equal(base) || !asked[0].to.Equal(base.Add(5*time.Second)) {
		t.Fatalf("asked %+v", asked)
	}

	covered = true
	if e, _ := s.Get("ended"); !e.HasClip {
		t.Fatal("has_clip not set when the recordings cover the event")
	}
	asked = nil
	if e, _ := s.Get("live"); !e.HasClip {
		t.Fatal("a live event is not covered up to now")
	}
	if len(asked) != 1 || asked[0].camera != "door" || !asked[0].from.Equal(base.Add(10*time.Second)) || !asked[0].to.Equal(now) {
		t.Fatalf("live asked %+v", asked)
	}

	yes := true
	if l := s.List(Filter{HasClip: &yes}); len(l) != 2 {
		t.Fatalf("List with has_clip: %d events", len(l))
	}

	// The recording went away: has_clip is decided again, not remembered.
	covered = false
	if e, _ := s.Get("ended"); e.HasClip {
		t.Fatal("has_clip stayed after the recordings were gone")
	}
	s.SetClip("ended", true, base, now)
	if e, _ := s.Get("ended"); !e.HasClip {
		t.Fatal("a clip set by hand was cleared")
	}
}

// Export keeps the ended events with their thumbnail, and Import brings them
// back; live events have nothing to replay yet.
func TestExportImportEndedEventsWithThumbnails(t *testing.T) {
	base := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	s := New(10, 0)
	s.now = func() time.Time { return base.Add(time.Minute) }

	first := coveredTrack("first", "person", base, base.Add(time.Second))
	s.Start("yard", first)
	s.SetPicture("first", []byte("thumb-first"), []byte("snapshot-first"))
	s.End(first)
	second := coveredTrack("second", "car", base.Add(2*time.Second), base.Add(3*time.Second))
	s.Start("door", second)
	s.End(second)
	live := coveredTrack("live", "dog", base.Add(4*time.Second), base.Add(4*time.Second))
	s.Start("door", live)
	s.SetPicture("live", []byte("thumb-live"), nil)

	saved := s.Export()
	if len(saved) != 2 || saved[0].ID != "first" || saved[1].ID != "second" {
		t.Fatalf("export %+v", saved)
	}
	if string(saved[0].Thumbnail) != "thumb-first" {
		t.Fatalf("thumbnail not exported: %q", saved[0].Thumbnail)
	}

	re := New(10, 0)
	re.Import(saved)
	e, ok := re.Get("first")
	if !ok || e.Camera != "yard" || e.Label != "person" || e.EndTime == nil ||
		*e.EndTime != *saved[0].EndTime || string(e.Thumbnail) != "thumb-first" ||
		string(e.Snapshot) != "thumb-first" || !e.HasSnapshot {
		t.Fatalf("round trip: %+v %v", e, ok)
	}
	if _, ok := re.Get("live"); ok {
		t.Fatal("a live event was imported")
	}
	if again := re.Export(); len(again) != 2 || again[0].ID != "first" || string(again[0].Thumbnail) != "thumb-first" {
		t.Fatalf("export after import %+v", again)
	}

	// Importing the same list again changes nothing; entries without an id or
	// an end are skipped too.
	before := re.Len()
	re.Import(append(append([]Saved{}, saved...), Saved{Event: Event{ID: "no-end"}}, Saved{Event: Event{EndTime: saved[0].EndTime}}))
	if re.Len() != before {
		t.Fatalf("import duplicated events: %d, want %d", re.Len(), before)
	}
}
