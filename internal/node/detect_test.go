package node

import (
	"log/slog"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/event"
	"aerie/internal/motion"
)

func testNode(t *testing.T) *Node {
	t.Helper()
	cfg, err := config.Parse([]byte("node: {id: n}\npool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// Motion boxes become a tracked event with a picture, and the event ends when
// the motion is gone for long enough.
func TestMotionBecomesEvents(t *testing.T) {
	n := testNode(t)
	const w, h = 160, 120
	frame := make([]byte, w*h*3/2)
	for i := range frame[:w*h] {
		frame[i] = 90
	}
	at := time.Now()
	moved := []motion.Box{{X1: 20, Y1: 20, X2: 100, Y2: 100}}
	n.detected("yard", at, frame, w, h, moved)
	n.detected("yard", at.Add(100*time.Millisecond), frame, w, h, moved)
	list := n.Events().List(event.Filter{})
	if len(list) != 1 || list[0].Label != "motion" || list[0].EndTime != nil {
		t.Fatalf("%+v", list)
	}
	if len(list[0].Thumbnail) == 0 {
		t.Fatal("no picture")
	}
	for i := range 12 {
		n.detected("yard", at.Add(time.Duration(i+1)*time.Second), frame, w, h, nil)
	}
	if list = n.Events().List(event.Filter{}); len(list) != 1 || list[0].EndTime == nil || len(list[0].Snapshot) == 0 {
		t.Fatalf("%+v", list)
	}
}

// The global switches stop the work, to save CPU.
func TestExtrasSwitchDetectionOff(t *testing.T) {
	n := testNode(t)
	off := false
	if err := n.SetExtras(config.ExtraSetting{Detection: &off}); err != nil {
		t.Fatal(err)
	}
	const w, h = 160, 120
	frame := make([]byte, w*h*3/2)
	for i := range 3 {
		n.detected("yard", time.Now().Add(time.Duration(i)*time.Second), frame, w, h, []motion.Box{{X1: 20, Y1: 20, X2: 100, Y2: 100}})
	}
	if l := n.Events().List(event.Filter{}); len(l) != 0 {
		t.Fatalf("%d events while switched off", len(l))
	}
	on := true
	if err := n.SetExtras(config.ExtraSetting{Detection: &on}); err != nil || !n.DetectionOn() || !n.Extras().EventsOn() {
		t.Fatalf("%v %+v", err, n.Extras())
	}
}
