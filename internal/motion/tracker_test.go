package motion

import (
	"log/slog"
	"testing"
	"time"
)

func TestTracker(t *testing.T) {
	tr := NewTracker(slog.New(slog.DiscardHandler))
	events, cancel := tr.Subscribe()
	defer cancel()
	tr.cams["yard"] = &track{fps: 2, running: true}
	start := time.Date(2026, 12, 20, 13, 0, 0, 0, time.UTC)
	at := func(s float64) time.Time { return start.Add(time.Duration(s * float64(time.Second))) }
	for i := range 80 { // 40 seconds; something moves from 12 to 14
		n := 0
		if i >= 24 && i < 28 {
			n = 2
		}
		tr.add("yard", at(float64(i)/2), n, 5*time.Second)
	}
	for _, c := range []struct {
		from, to float64
		motion   int
		analysed bool
	}{{0, 10, 0, true}, {10, 20, 8, true}, {20, 30, 0, true}, {35, 45, 0, false}, {50, 60, 0, false}} {
		if n, ok := tr.Count("yard", at(c.from), at(c.to)); n != c.motion || ok != c.analysed {
			t.Errorf("%v to %v: %d %v", c.from, c.to, n, ok)
		}
	}
	if _, ok := tr.Count("door", at(0), at(10)); ok || tr.Lag("door") != 0 || tr.Lag("yard") != lag {
		t.Error("a camera that is not analysed")
	}
	if a, b := <-events, <-events; !a.Active || b.Active || len(events) != 0 || tr.Active("yard") {
		t.Error("events", a, b, len(events))
	}
}

func TestPolygon(t *testing.T) {
	if p := polygon("0,0,640,0,640,360", 640, 360); len(p) != 3 || p[2] != [2]int{640, 360} {
		t.Error("pixels:", p)
	}
	for _, s := range []string{"", "1,2", "0,0,900,0,640,360", "a,b,c,d,e,f", "0,0,1,1,1"} {
		if ValidMask(s, 640, 360) {
			t.Errorf("accepted %q", s)
		}
	}
}

func TestClock(t *testing.T) {
	start := time.Date(2026, 12, 20, 13, 0, 0, 0, time.UTC)
	const step = 500 * time.Millisecond
	c := &clock{next: start, step: step}
	// Ten pictures arrive together after five seconds.
	for i := range 10 {
		if at := c.tick(start.Add(5*time.Second + time.Duration(i)*time.Millisecond)); !at.Equal(start.Add(time.Duration(i) * step)) {
			t.Fatalf("picture %d at %v", i, at.Sub(start))
		}
	}
	// Over a day, a clock that is off by 0.1% either way must be followed.
	for _, skew := range []time.Duration{step / 1000, -step / 1000} {
		c := &clock{next: start, step: step}
		for i := range 2 * 86400 {
			taken := start.Add(time.Duration(i) * (step + skew))
			at := c.tick(taken.Add(200 * time.Millisecond))
			if off := at.Sub(taken); off > 300*time.Millisecond || off < -1500*time.Millisecond {
				t.Fatalf("skew %v: off by %v after %d pictures", skew, off, i)
			}
		}
	}
}

// Samples keep the rate they were taken at: changing motion.fps does not make
// old, fully analysed video look unchecked (or the other way round).
func TestCountAcrossFPSChange(t *testing.T) {
	tr := NewTracker(slog.New(slog.DiscardHandler))
	c := &track{fps: 1, running: true}
	tr.cams["yard"] = c
	start := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	for i := range 10 { // 10 seconds at one picture a second, nothing moved
		tr.add("yard", start.Add(time.Duration(i)*time.Second), 0, 0)
	}
	if _, ok := tr.Count("yard", start, start.Add(10*time.Second)); !ok {
		t.Fatal("fully analysed video was called unchecked")
	}
	c.fps = 5 // the setting changes
	if _, ok := tr.Count("yard", start, start.Add(10*time.Second)); !ok {
		t.Fatal("old samples were judged by the new rate")
	}
	for i := range 10 { // and the new samples are at five a second
		tr.add("yard", start.Add(10*time.Second+time.Duration(i)*200*time.Millisecond), 1, 0)
	}
	if n, ok := tr.Count("yard", start.Add(10*time.Second), start.Add(12*time.Second)); !ok || n != 10 {
		t.Fatalf("%d %v", n, ok)
	}
}

// A subscriber that falls behind still gets the latest state, not a stale one.
func TestEventsKeepTheLatest(t *testing.T) {
	tr := NewTracker(slog.New(slog.DiscardHandler))
	events, cancel := tr.Subscribe()
	defer cancel()
	tr.cams["yard"] = &track{fps: 2, running: true}
	start := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	for i := range 200 { // 100 on and off pairs, never read meanwhile
		n := 0
		if i%2 == 0 {
			n = 1
		}
		tr.add("yard", start.Add(time.Duration(i)*time.Second), n, 0)
	}
	var last Event
	for {
		select {
		case e := <-events:
			last = e
			continue
		default:
		}
		break
	}
	if last.Active || tr.Active("yard") {
		t.Fatalf("last event %+v, active %v", last, tr.Active("yard"))
	}
}

// The rate is measured over the window that has samples, not a fixed one.
func TestFPS(t *testing.T) {
	tr := NewTracker(slog.New(slog.DiscardHandler))
	tr.cams["yard"] = &track{fps: 5, running: true}
	now := time.Now()
	for i := range 11 { // two seconds at five a second
		tr.add("yard", now.Add(-2*time.Second+time.Duration(i)*200*time.Millisecond), 0, 0)
	}
	if got := tr.FPS("yard"); got < 4.5 || got > 5.5 {
		t.Fatalf("fps %v", got)
	}
}
