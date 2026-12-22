package node

import (
	"fmt"
	"log/slog"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/event"
)

// TestHeardStartsAndEndsSoundEvent checks that a loud sound opens one event,
// that it stays open while the sound goes on or the quiet spell is shorter
// than soundQuiet, and that it ends once the camera has been quiet for it.
func TestHeardStartsAndEndsSoundEvent(t *testing.T) {
	n := testNode(t)
	at := time.Now()
	n.heard("yard", 60, 80, at)

	list := n.Events().List(event.Filter{})
	if len(list) != 1 || list[0].Label != "sound" || list[0].EndTime != nil {
		t.Fatalf("after a loud sound: %+v", list)
	}
	if got := list[0].StartTime; got != float64(at.UnixMilli())/1000 {
		t.Fatalf("event started at %v, want %v", got, at)
	}

	// A loud sound four seconds on keeps it alive...
	n.heard("yard", 60, 90, at.Add(4*time.Second))
	// ...so four seconds of quiet after that is not yet the end.
	n.heard("yard", 60, 10, at.Add(8*time.Second))
	if l := n.Events().List(event.Filter{}); len(l) != 1 || l[0].EndTime != nil {
		t.Fatalf("ended before the quiet spell: %+v", l)
	}
	// Five seconds is.
	n.heard("yard", 60, 10, at.Add(9*time.Second))
	if l := n.Events().List(event.Filter{}); len(l) != 1 || l[0].EndTime == nil {
		t.Fatalf("not ended after the quiet spell: %+v", l)
	}

	// A loud sound after that starts a new event.
	n.heard("yard", 60, 80, at.Add(20*time.Second))
	if l := n.Events().List(event.Filter{}); len(l) != 2 {
		t.Fatalf("a new sound did not start a new event: %+v", l)
	}
}

// TestHeardNothingWhenEventsOff checks that switching events off stops sound
// events, even for loud sound.
func TestHeardNothingWhenEventsOff(t *testing.T) {
	n := testNode(t)
	off := false
	if err := n.SetExtras(config.ExtraSetting{Events: &off}); err != nil {
		t.Fatal(err)
	}
	at := time.Now()
	n.heard("yard", 60, 100, at)
	n.heard("yard", 60, 100, at.Add(time.Second))
	n.heard("yard", 60, 0, at.Add(10*time.Second))
	if l := n.Events().List(event.Filter{}); len(l) != 0 {
		t.Fatalf("%d sound events while events are off: %+v", len(l), l)
	}
}

// soundNode starts a node whose settings live in file, as a restart would.
func soundNode(t *testing.T, file string) *Node {
	t.Helper()
	cfg, err := config.Parse([]byte(fmt.Sprintf("node: {id: n, settings_file: %q}\npool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n", file)))
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.LoadSettings(); err != nil { // what the app does at startup
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// TestSoundSettingsPersist checks that sound detection and keeping a camera's
// audio survive a restart through the settings file.
func TestSoundSettingsPersist(t *testing.T) {
	file := t.TempDir() + "/settings.yml"
	n := soundNode(t, file)
	sd := config.SoundDetection{Enabled: true, Level: 75}
	if err := n.SetSoundDetection("yard", sd); err != nil {
		t.Fatal(err)
	}
	if err := n.SetCameraAudio("yard", true); err != nil {
		t.Fatal(err)
	}
	cam := n.Pool().Cameras["yard"]
	if cam.SoundDetection != sd || !cam.Audio {
		t.Fatalf("not set now: %+v", cam)
	}

	// A new node reading the same settings file is a restart.
	n = soundNode(t, file)
	cam = n.Pool().Cameras["yard"]
	if cam.SoundDetection != sd || !cam.Audio {
		t.Fatalf("not kept over a restart: %+v", cam)
	}
}
