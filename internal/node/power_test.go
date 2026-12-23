package node

import (
	"context"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/event"
	"aerie/internal/motion"
)

// Pause on battery is off by default and only pauses a known, discharging
// battery when the setting is on. Charging and machines without a battery are
// never paused.
func TestPausedOnBattery(t *testing.T) {
	on, off := true, false

	// The setting is off, so even a discharging battery changes nothing.
	n := testNode(t)
	n.SetBattery(40, false)
	if n.PausedOnBattery() || !n.detectionRuns() {
		t.Fatal("detection paused while the setting is off")
	}

	// Setting on and discharging: paused.
	if err := n.SetExtras(config.ExtraSetting{PauseOnBattery: &on}); err != nil {
		t.Fatal(err)
	}
	n.SetBattery(40, false)
	if !n.PausedOnBattery() || n.detectionRuns() {
		t.Fatal("not paused while discharging with the setting on")
	}

	// Charging, even at a low level, is not battery power.
	n.SetBattery(5, true)
	if n.PausedOnBattery() || !n.detectionRuns() {
		t.Fatal("paused while charging")
	}

	// Setting off wins over a discharging battery.
	if err := n.SetExtras(config.ExtraSetting{PauseOnBattery: &off}); err != nil {
		t.Fatal(err)
	}
	n.SetBattery(40, false)
	if n.PausedOnBattery() || !n.detectionRuns() {
		t.Fatal("paused with the setting off")
	}

	// A machine that reports no battery is never paused, even with the
	// setting on.
	m := testNode(t)
	if err := m.SetExtras(config.ExtraSetting{PauseOnBattery: &on}); err != nil {
		t.Fatal(err)
	}
	if m.PausedOnBattery() || !m.detectionRuns() {
		t.Fatal("paused without a battery")
	}
}

// While paused, motion analysis, detected and heard do nothing; charging
// resumes them without a restart.
func TestDetectionPausesOnBattery(t *testing.T) {
	on := true
	n := testNodeWith(t, "")
	if err := n.SetExtras(config.ExtraSetting{PauseOnBattery: &on}); err != nil {
		t.Fatal(err)
	}
	cam := n.Pool().Cameras["yard"]
	n.SetBattery(50, false)

	if n.motionAnalysis("yard", cam) {
		t.Fatal("motion analysis runs on battery")
	}
	const w, h = 160, 120
	frame := motionFrame(w, h)
	box := []motion.Box{{X1: 20, Y1: 20, X2: 100, Y2: 100}}
	at := time.Now()
	for i := range 3 {
		n.detected("yard", at.Add(time.Duration(i)*time.Second), frame, w, h, box)
	}
	n.heard("yard", 60, 90, at)
	if l := n.Events().List(event.Filter{}); len(l) != 0 {
		t.Fatalf("%d events while paused: %+v", len(l), l)
	}

	// Plugging in resumes both without a restart.
	n.SetBattery(50, true)
	if !n.motionAnalysis("yard", cam) {
		t.Fatal("motion analysis stays off while charging")
	}
	at = at.Add(time.Minute)
	for i := range 2 {
		n.detected("yard", at.Add(time.Duration(i)*100*time.Millisecond), frame, w, h, box)
	}
	n.heard("yard", 60, 90, at)
	l := n.Events().List(event.Filter{})
	labels := map[string]bool{}
	for _, e := range l {
		labels[e.Label] = true
	}
	if len(l) != 2 || !labels["motion"] || !labels["sound"] {
		t.Fatalf("detection did not resume: %+v", l)
	}
}

// applyPower reacts to the charger coming and going: it restarts cameras and,
// when pausing, ends every open track and its event.
func TestApplyPowerEndsTracksAndEvents(t *testing.T) {
	on := true
	n := testNode(t)
	// The setting is on but no battery is known yet, so nothing pauses.
	if err := n.SetExtras(config.ExtraSetting{PauseOnBattery: &on}); err != nil {
		t.Fatal(err)
	}
	const w, h = 160, 120
	frame := motionFrame(w, h)
	box := []motion.Box{{X1: 20, Y1: 20, X2: 100, Y2: 100}}
	at := time.Now()
	n.detected("yard", at, frame, w, h, box)
	n.detected("yard", at.Add(100*time.Millisecond), frame, w, h, box)
	list := n.Events().List(event.Filter{})
	if len(list) != 1 || list[0].EndTime != nil {
		t.Fatalf("no open event to end: %+v", list)
	}
	tr := n.trackerFor("yard")
	if len(tr.Tracks()) == 0 {
		t.Fatal("no open track to end")
	}

	_, cancelled := attachFakeRunner(n, "yard")
	n.SetBattery(30, false)
	n.applyPower()
	if !n.PausedOnBattery() || !*cancelled {
		t.Fatalf("applyPower did not pause and restart cameras: paused %v cancelled %v", n.PausedOnBattery(), *cancelled)
	}
	list = n.Events().List(event.Filter{})
	if len(list) != 1 || list[0].EndTime == nil {
		t.Fatalf("event stayed open while paused: %+v", list)
	}
	if got := len(tr.Tracks()); got != 0 {
		t.Fatalf("%d tracks stayed while paused", got)
	}

	// Applying the same state again does nothing, and charging resumes.
	n.SetBattery(30, true)
	n.applyPower()
	if n.PausedOnBattery() {
		t.Fatal("still paused while charging")
	}
}

// Reconcile asks whether detection is paused while it holds the node lock, so
// reading the battery there must not need that same lock: with the battery
// guarded by it, starting a camera on battery deadlocked reconcile and
// applyPower. The battery has its own mutex now.
func TestPowerOnBatteryReconcileDoesNotDeadlock(t *testing.T) {
	on := true
	n := testNodeWith(t, "")
	if err := n.SetExtras(config.ExtraSetting{PauseOnBattery: &on}); err != nil {
		t.Fatal(err)
	}
	// Motion and sound both make starting the camera ask about the battery.
	p := n.Pool()
	cam := p.Cameras["yard"]
	cam.SoundDetection.Enabled = true
	p.Cameras["yard"] = cam
	if err := n.UpdatePool(p); err != nil {
		t.Fatal(err)
	}
	n.SetBattery(40, false) // discharging

	// An already cancelled run context lets reconcile start cameras without
	// opening a stream.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	n.mu.Lock()
	n.runCtx = ctx
	n.mu.Unlock()

	done := make(chan struct{}, 2)
	go func() { n.reconcile(); done <- struct{}{} }()
	go func() { n.applyPower(); done <- struct{}{} }()
	for range 2 {
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("reconcile and applyPower deadlocked on the battery state")
		}
	}
}
