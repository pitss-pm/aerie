package node

import (
	"errors"
	"log/slog"
	"math"
	"reflect"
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

func testNodeWith(t *testing.T, extra string) *Node {
	t.Helper()
	cfg, err := config.Parse([]byte("node: {id: n" + extra + "}\npool: {cameras: {yard: {url: \"rtsp://x/1\", motion: {enabled: true}}, door: {url: \"rtsp://x/2\", motion: {enabled: true}}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func motionFrame(w, h int) []byte {
	frame := make([]byte, w*h*3/2)
	for i := range frame[:w*h] {
		frame[i] = 90
	}
	return frame
}

// The master switch stops motion analysis, detections and events, while
// turnings things back on resumes them.
func TestExtrasMasterSwitchStopsDetection(t *testing.T) {
	off, on := false, true
	const w, h = 160, 120
	frame := motionFrame(w, h)
	box := []motion.Box{{X1: 20, Y1: 20, X2: 100, Y2: 100}}

	n := testNodeWith(t, "")
	cam := n.Pool().Cameras["yard"]
	if !n.motionAnalysis("yard", cam) {
		t.Fatal("motion analysis should start on")
	}
	if err := n.SetExtras(config.ExtraSetting{Enabled: &off}); err != nil {
		t.Fatal(err)
	}
	if n.DetectionEnabledOn() || n.motionAnalysis("yard", cam) || !n.DetectionOn() || !n.EventsOn() {
		t.Fatalf("extras after master off: %+v", n.Extras())
	}
	for i := range 3 {
		n.detected("yard", time.Now().Add(time.Duration(i)*time.Second), frame, w, h, box)
	}
	if l := n.Events().List(event.Filter{}); len(l) != 0 {
		t.Fatalf("%d events while master is off", len(l))
	}

	if err := n.SetExtras(config.ExtraSetting{Enabled: &on}); err != nil || !n.DetectionEnabledOn() || !n.motionAnalysis("yard", cam) {
		t.Fatalf("master back on: %v %+v", err, n.Extras())
	}
	at := time.Now()
	n.detected("yard", at, frame, w, h, box)
	n.detected("yard", at.Add(100*time.Millisecond), frame, w, h, box)
	if l := n.Events().List(event.Filter{}); len(l) != 1 {
		t.Fatalf("master back on did not detect: %d events", len(l))
	}
}

// A camera's detection switch stops just that camera.
func TestExtrasCameraSwitchStopsOneCamera(t *testing.T) {
	const w, h = 160, 120
	frame := motionFrame(w, h)
	box := []motion.Box{{X1: 20, Y1: 20, X2: 100, Y2: 100}}

	n := testNodeWith(t, "")
	if err := n.SetExtras(config.ExtraSetting{Cameras: map[string]bool{"yard": false}}); err != nil {
		t.Fatal(err)
	}
	if n.CameraDetectionOn("yard") || !n.CameraDetectionOn("door") {
		t.Fatalf("camera switches: %v yard %v door", n.CameraDetectionOn("yard"), n.CameraDetectionOn("door"))
	}
	if n.motionAnalysis("yard", n.Pool().Cameras["yard"]) || !n.motionAnalysis("door", n.Pool().Cameras["door"]) {
		t.Fatal("motion analysis should be skipped only for the switched-off camera")
	}
	at := time.Now()
	for i := range 2 {
		ts := at.Add(time.Duration(i) * 100 * time.Millisecond)
		n.detected("yard", ts, frame, w, h, box)
		n.detected("door", ts, frame, w, h, box)
	}
	list := n.Events().List(event.Filter{})
	if len(list) != 1 || list[0].Camera != "door" {
		t.Fatalf("expected only the door event, got %+v", list)
	}
}

// A type switched off drops that label before tracking; an unrelated label
// switched off keeps motion detections.
func TestExtrasTypeFilter(t *testing.T) {
	const w, h = 160, 120
	frame := motionFrame(w, h)
	box := []motion.Box{{X1: 20, Y1: 20, X2: 100, Y2: 100}}

	n := testNodeWith(t, "")
	if err := n.SetExtras(config.ExtraSetting{Types: map[string]bool{"motion": false}}); err != nil {
		t.Fatal(err)
	}
	at := time.Now()
	for i := range 3 {
		n.detected("yard", at.Add(time.Duration(i)*time.Second), frame, w, h, box)
	}
	if l := n.Events().List(event.Filter{}); len(l) != 0 {
		t.Fatalf("motion label was not filtered: %+v", l)
	}

	// A different type switched off leaves the built-in motion label on.
	n2 := testNodeWith(t, "")
	if err := n2.SetExtras(config.ExtraSetting{Types: map[string]bool{"person": false}}); err != nil {
		t.Fatal(err)
	}
	at2 := time.Now()
	n2.detected("yard", at2, frame, w, h, box)
	n2.detected("yard", at2.Add(100*time.Millisecond), frame, w, h, box)
	if l := n2.Events().List(event.Filter{}); len(l) != 1 || l[0].Label != "motion" {
		t.Fatalf("person filter dropped motion: %+v", l)
	}

	// Turning the motion type back on lets new detections through.
	if err := n.SetExtras(config.ExtraSetting{Types: map[string]bool{"motion": true}}); err != nil {
		t.Fatal(err)
	}
	at3 := at.Add(10 * time.Second)
	n.detected("yard", at3, frame, w, h, box)
	n.detected("yard", at3.Add(100*time.Millisecond), frame, w, h, box)
	if l := n.Events().List(event.Filter{}); len(l) != 1 {
		t.Fatalf("motion type back on: %+v", l)
	}
}

// attachFakeRunner puts a ready runner in n.running so tests can see whether
// SetExtras restarted cameras without starting ffmpeg.
func attachFakeRunner(n *Node, name string) (*camRunner, *bool) {
	cancelled := false
	done := make(chan struct{})
	close(done)
	r := &camRunner{name: name, cancel: func() { cancelled = true }, done: done}
	n.mu.Lock()
	delete(n.stopping, name)
	n.running[name] = r
	n.mu.Unlock()
	return r, &cancelled
}

func (n *Node) hasRunner(name string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	_, ok := n.running[name]
	return ok
}

// Type-only changes update settings without restarting cameras; master,
// motion and per-camera changes restart them and persist.
func TestExtrasRestartAndPersist(t *testing.T) {
	file := t.TempDir() + "/settings.yml"
	n := testNodeWith(t, ", settings_file: "+file)
	on, off := true, false

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Types: map[string]bool{"person": false}}); err != nil {
		t.Fatal(err)
	}
	if !n.hasRunner("yard") || n.Extras().TypeOn("person") || !n.Extras().TypeOn("motion") {
		t.Fatalf("type-only change restarted cameras or lost types: %+v", n.Extras())
	}

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Types: map[string]bool{"person": false}, Cameras: map[string]bool{"yard": false}}); err != nil {
		t.Fatal(err)
	}
	if n.hasRunner("yard") || n.CameraDetectionOn("yard") {
		t.Fatalf("camera switch did not restart cameras: extras %+v", n.Extras())
	}

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Enabled: &on, Types: map[string]bool{"person": false}, Cameras: map[string]bool{"yard": false}}); err != nil {
		t.Fatal(err)
	}
	if !n.hasRunner("yard") {
		t.Fatal("no-op master switch restarted cameras")
	}

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Enabled: &off, Types: map[string]bool{"person": false}, Cameras: map[string]bool{"yard": false}}); err != nil {
		t.Fatal(err)
	}
	if n.hasRunner("yard") || n.DetectionEnabledOn() {
		t.Fatalf("master switch did not restart cameras: extras %+v", n.Extras())
	}

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Enabled: &off, Types: map[string]bool{"person": true}, Cameras: map[string]bool{"yard": false}}); err != nil {
		t.Fatal(err)
	}
	if !n.hasRunner("yard") {
		t.Fatal("type-only change after master off restarted cameras")
	}

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Enabled: &off, Motion: &off, Types: map[string]bool{"person": true}, Cameras: map[string]bool{"yard": false}}); err != nil {
		t.Fatal(err)
	}
	if n.hasRunner("yard") || n.MotionOn() {
		t.Fatalf("motion switch did not restart cameras: extras %+v", n.Extras())
	}

	got, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	e := got.Extras
	if e == nil || e.EnabledOn() || e.MotionOn() || !e.DetectionOn() || !e.EventsOn() ||
		!e.TypeOn("person") || e.CameraOn("yard") {
		t.Fatalf("extras were not persisted: %+v", e)
	}
}

// Sensitivity thresholds filter small motion boxes before tracking: a box
// under the configured share or pixel area starts no event, while the
// defaults still let it through.
func TestSensitivityThresholdsFilterDetections(t *testing.T) {
	const w, h = 160, 120
	frame := motionFrame(w, h)
	// 20x20 = 400 pixels of 19200, a 2.08% share.
	small := []motion.Box{{X1: 20, Y1: 20, X2: 40, Y2: 40}}
	feed := func(n *Node, at time.Time, count int) {
		for i := range count {
			n.detected("yard", at.Add(time.Duration(i)*100*time.Millisecond), frame, w, h, small)
		}
	}

	// Default share (0.1%) keeps the small box.
	n := testNodeWith(t, "")
	feed(n, time.Now(), 2)
	if l := n.Events().List(event.Filter{}); len(l) != 1 {
		t.Fatalf("default sensitivity dropped the small box: %+v", l)
	}

	// Raising the minimum share to 5% drops it before tracking.
	n = testNodeWith(t, "")
	if err := n.SetExtras(config.ExtraSetting{Sensitivity: config.SensitivitySetting{DetectionMinShare: 0.05}}); err != nil {
		t.Fatal(err)
	}
	feed(n, time.Now(), 3)
	if l := n.Events().List(event.Filter{}); len(l) != 0 {
		t.Fatalf("raised share kept %d events: %+v", len(l), l)
	}

	// Raising the minimum detection area above 400 pixels also drops it.
	n = testNodeWith(t, "")
	if err := n.SetExtras(config.ExtraSetting{Sensitivity: config.SensitivitySetting{DetectionMinArea: 1000}}); err != nil {
		t.Fatal(err)
	}
	feed(n, time.Now(), 3)
	if l := n.Events().List(event.Filter{}); len(l) != 0 {
		t.Fatalf("raised min area kept %d events: %+v", len(l), l)
	}

	// A non-zero sensitivity min area overrides the camera's detection.min_area.
	cfg, err := config.Parse([]byte("node: {id: n}\npool: {cameras: {yard: {url: \"rtsp://x/1\", motion: {enabled: true}, detection: {min_area: 5000}}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err = New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	if err := n.SetExtras(config.ExtraSetting{Sensitivity: config.SensitivitySetting{DetectionMinArea: 10}}); err != nil {
		t.Fatal(err)
	}
	feed(n, time.Now(), 2)
	if l := n.Events().List(event.Filter{}); len(l) != 1 {
		t.Fatalf("sensitivity min area did not override camera min area: %+v", l)
	}
}

// Motion threshold and contour area changes reconnect cameras; detection box
// share and min area changes do not. Invalid values are rejected without
// changing or saving anything.
func TestSensitivityRestartsAndValidation(t *testing.T) {
	file := t.TempDir() + "/settings.yml"
	n := testNodeWith(t, ", settings_file: "+file)

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Sensitivity: config.SensitivitySetting{MotionThreshold: 50}}); err != nil {
		t.Fatal(err)
	}
	if n.hasRunner("yard") || n.Extras().Sensitivity.MotionThreshold != 50 {
		t.Fatalf("threshold change did not restart or store: %+v", n.Extras())
	}

	// Share and min area changes need no reconnect.
	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Sensitivity: config.SensitivitySetting{
		MotionThreshold: 50, DetectionMinShare: 0.005, DetectionMinArea: 250,
	}}); err != nil {
		t.Fatal(err)
	}
	if !n.hasRunner("yard") {
		t.Fatal("detection box threshold change restarted cameras")
	}
	if got := n.Extras().Sensitivity; got.DetectionMinShare != 0.005 || got.DetectionMinArea != 250 {
		t.Fatalf("box thresholds not stored: %+v", got)
	}

	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{Sensitivity: config.SensitivitySetting{
		MotionThreshold: 50, MotionArea: 40, DetectionMinShare: 0.005, DetectionMinArea: 250,
	}}); err != nil {
		t.Fatal(err)
	}
	if n.hasRunner("yard") || n.Extras().Sensitivity.MotionArea != 40 {
		t.Fatalf("motion area change did not restart or store: %+v", n.Extras())
	}

	// Persisted sensitivity survives a settings read.
	got, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if got.Extras == nil || got.Extras.Sensitivity != (config.SensitivitySetting{
		MotionThreshold: 50, MotionArea: 40, DetectionMinShare: 0.005, DetectionMinArea: 250,
	}) {
		t.Fatalf("sensitivity not persisted: %+v", got.Extras)
	}

	// Invalid values are BadSetting errors and leave the saved extras alone.
	before := n.Extras()
	attachFakeRunner(n, "yard")
	for _, s := range []config.SensitivitySetting{
		{MotionThreshold: 300},
		{MotionThreshold: -1},
		{MotionArea: 10001},
		{DetectionMinShare: 1.5},
		{DetectionMinShare: math.NaN()},
		{DetectionMinArea: 1000001},
	} {
		err := n.SetExtras(config.ExtraSetting{Sensitivity: s})
		var badSetting BadSetting
		if !errors.As(err, &badSetting) {
			t.Fatalf("invalid sensitivity %+v: got %v, want BadSetting", s, err)
		}
		if !reflect.DeepEqual(n.Extras(), before) || !n.hasRunner("yard") {
			t.Fatalf("invalid sensitivity %+v changed state: %+v", s, n.Extras())
		}
	}
	got, err = config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if got.Extras == nil || got.Extras.Sensitivity != before.Sensitivity {
		t.Fatalf("invalid sensitivity overwrote saved settings: %+v", got.Extras)
	}
}
