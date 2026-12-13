package node

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/event"
	"aerie/internal/motion"
	"aerie/internal/track"
)

// trackerFor returns the tracker of a camera, making it the first time.
func (n *Node) trackerFor(camera string) *track.Tracker {
	n.trackMu.Lock()
	defer n.trackMu.Unlock()
	tr := n.trackers[camera]
	if tr == nil {
		tr = track.New(track.DefaultConfig())
		n.trackers[camera] = tr
	}
	return tr
}

// Extras returns the optional work that is switched on.
func (n *Node) Extras() config.ExtraSetting {
	n.extrasMu.Lock()
	defer n.extrasMu.Unlock()
	return n.extras
}

// MotionOn, DetectionOn and EventsOn tell whether that part runs here.
func (n *Node) MotionOn() bool    { return n.Extras().MotionOn() }
func (n *Node) DetectionOn() bool { return n.Extras().DetectionOn() }
func (n *Node) EventsOn() bool    { return n.Extras().EventsOn() }

// DetectionEnabledOn tells whether the master detection switch is on.
func (n *Node) DetectionEnabledOn() bool { return n.Extras().EnabledOn() }

// CameraDetectionOn tells whether detection runs for one camera.
func (n *Node) CameraDetectionOn(name string) bool { return n.Extras().CameraOn(name) }

// motionAnalysis tells whether a camera runs motion analysis: its own motion
// switch, the motion switch, the master detection switch and the camera's
// detection switch must all be on.
func (n *Node) motionAnalysis(name string, cam config.CameraConfig) bool {
	return cam.Motion.On() && n.MotionOn() && n.DetectionEnabledOn() && n.CameraDetectionOn(name)
}

// normalizeGroups checks the camera groups of the extras settings: group
// names are trimmed and must be 1 to 64 characters, camera names must be
// non-empty and exist in the pool, and repeated cameras are listed once. The
// result is never nil, so callers can store and serve it as an empty object.
func normalizeGroups(groups map[string][]string, pool map[string]config.CameraConfig) (map[string][]string, error) {
	out := map[string][]string{}
	names := make([]string, 0, len(groups))
	for name := range groups {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, raw := range names {
		name := strings.TrimSpace(raw)
		if n := utf8.RuneCountInString(name); n == 0 || n > 64 {
			return nil, bad("A camera group name must be 1 to 64 characters.")
		}
		if _, dup := out[name]; dup {
			return nil, bad("The camera group %q is listed more than once.", name)
		}
		seen := map[string]bool{}
		clean := make([]string, 0, len(groups[raw]))
		for _, cam := range groups[raw] {
			if strings.TrimSpace(cam) == "" {
				return nil, bad("Camera group %q has an empty camera name.", name)
			}
			if _, ok := pool[cam]; !ok {
				return nil, bad("Camera group %q names camera %q, which is not in the pool.", name, cam)
			}
			if seen[cam] {
				continue
			}
			seen[cam] = true
			clean = append(clean, cam)
		}
		out[name] = clean
	}
	return out, nil
}

// SetExtras switches optional work on or off and keeps it. Motion runs in the
// camera's process, so cameras reconnect when motion, the master detection
// switch, a camera's own switch or the motion sensitivity changes; type
// filters, the detection box thresholds, the people counter, camera groups
// and face sensitivity alone do not restart anything.
// Invalid sensitivity values or camera groups are rejected before anything
// is stored or saved.
func (n *Node) SetExtras(e config.ExtraSetting) error {
	if err := e.Sensitivity.Validate(); err != nil {
		return bad("%s", err)
	}
	groups, err := normalizeGroups(e.Groups, n.Pool().Cameras)
	if err != nil {
		return err
	}
	e.Groups = groups
	n.extrasMu.Lock()
	was := n.extras
	n.extras = e
	n.extrasMu.Unlock()
	s := n.saved
	s.Extras = &e
	if err := n.save(s); err != nil {
		return err
	}
	onOff := map[bool]string{true: "on", false: "off"}
	switch {
	case was.EnabledOn() != e.EnabledOn():
		n.restartCameras("detection was switched " + onOff[e.EnabledOn()])
	case was.MotionOn() != e.MotionOn():
		n.restartCameras("motion detection was switched " + onOff[e.MotionOn()])
	default:
		changed := map[string]bool{}
		for name := range was.Cameras {
			if was.CameraOn(name) != e.CameraOn(name) {
				changed[name] = true
			}
		}
		for name := range e.Cameras {
			if was.CameraOn(name) != e.CameraOn(name) {
				changed[name] = true
			}
		}
		wasSens, nowSens := was.Sensitivity.Effective(), e.Sensitivity.Effective()
		switch {
		case len(changed) > 0:
			names := make([]string, 0, len(changed))
			for name := range changed {
				names = append(names, name)
			}
			sort.Strings(names)
			n.restartCameras("detection for " + strings.Join(names, ", ") + " was switched " + onOff[e.CameraOn(names[0])])
		case wasSens.MotionThreshold != nowSens.MotionThreshold || wasSens.MotionArea != nowSens.MotionArea:
			n.restartCameras("motion sensitivity changed")
		}
	}
	return nil
}

// restartCameras stops every camera and lets reconcile start them again with
// the current settings.
func (n *Node) restartCameras(why string) {
	n.mu.Lock()
	for name, r := range n.running {
		n.stopLocked(name, r, why)
	}
	n.mu.Unlock()
	n.reconcile()
}

// Events returns what was detected and kept.
func (n *Node) Events() *event.Store { return n.events }

// detected follows the motion boxes of one analysed picture: it matches them
// to tracks and keeps the tracks as events. It runs in the camera's motion
// loop, so it does no work that can wait.
func (n *Node) detected(camera string, at time.Time, frame []byte, w, h int, boxes []motion.Box) {
	extras := n.Extras()
	if !extras.EnabledOn() || !extras.DetectionOn() || !extras.EventsOn() || !extras.CameraOn(camera) {
		return
	}
	pool := n.Pool()
	cam, ok := pool.Cameras[camera]
	if !ok || !cam.Detection.On() || !cam.Detection.EventsOn() {
		return
	}
	n.events.SetLimits(cam.Detection.Keep, cam.Detection.Retain.D())

	// Motion boxes are objects as they are: the threshold is the smallest
	// share of the picture a motion box may cover to become a detection.
	sens := extras.Sensitivity.Effective()
	m := &detect.MotionModel{W: w, H: h, Threshold: sens.DetectionMinShare}
	for _, b := range boxes {
		m.Boxes = append(m.Boxes, detect.Box{X1: b.X1, Y1: b.Y1, X2: b.X2, Y2: b.Y2})
	}
	keep := map[string]bool{}
	for _, l := range cam.Detection.Labels {
		keep[l] = true
	}
	minArea := cam.Detection.MinArea
	if sens.DetectionMinArea > 0 {
		minArea = sens.DetectionMinArea
	}
	r := &detect.Runner{Model: m, IoU: 0.45, MinArea: minArea, Keep: keep}
	dets, err := r.Detect(context.Background(), detect.Frame{W: w, H: h, Y: frame[:w*h]})
	if err != nil {
		return
	}
	// A type switched off in the UI is dropped before tracking, so it never
	// starts a track or becomes an event.
	kept := dets[:0]
	for _, d := range dets {
		if extras.TypeOn(d.Label) {
			kept = append(kept, d)
		}
	}
	dets = kept
	for _, change := range n.trackerFor(camera).Update(at, dets) {
		switch change.Type {
		case track.Started:
			e := n.events.Start(camera, change.Track)
			n.events.SetPicture(e.ID, picture(frame, w, h, change.Track.Box, 1), nil)
			n.faceMark(e.ID, at)
			n.enqueueFace(camera, e.ID, at, frame, w, h)
		case track.Updated:
			e, ok := n.events.Update(change.Track)
			if ok && n.faceDue(e.ID, at) {
				n.enqueueFace(camera, e.ID, at, frame, w, h)
			}
		case track.Ended:
			e, ok := n.events.End(change.Track)
			if !ok {
				n.faceForget(change.Track.ID)
				continue
			}
			box := change.Track.Box
			n.events.SetPicture(e.ID, picture(frame, w, h, box, 1), picture(frame, w, h, box, 2))
			start, end := change.Track.Start, change.Track.Updated
			has := false
			for _, rec := range n.arc.Range(camera, start, end) {
				has = has || rec.End.After(start)
			}
			n.events.SetClip(e.ID, has, start, end)
			n.faceForget(e.ID)
			n.enqueueFace(camera, e.ID, at, frame, w, h)
		}
	}
}

// picture cuts a box out of the luma plane as a JPEG, grown by grow times its
// size around it. It returns nil for an empty box.
func picture(frame []byte, w, h int, b detect.Box, grow int) []byte {
	if grow > 1 {
		cx, cy := (b.X1+b.X2)/2, (b.Y1+b.Y2)/2
		dx, dy := (b.X2-b.X1)*grow/2, (b.Y2-b.Y1)*grow/2
		b = detect.Box{X1: cx - dx, Y1: cy - dy, X2: cx + dx, Y2: cy + dy}
	}
	b = b.Clamp(w, h)
	if b.Empty() || len(frame) < w*h {
		return nil
	}
	img := &image.Gray{Pix: make([]byte, 0, b.Area()), Stride: b.X2 - b.X1, Rect: image.Rect(0, 0, b.X2-b.X1, b.Y2-b.Y1)}
	for y := b.Y1; y < b.Y2; y++ {
		img.Pix = append(img.Pix, frame[y*w+b.X1:y*w+b.X2]...)
	}
	var buf bytes.Buffer
	if jpeg.Encode(&buf, img, &jpeg.Options{Quality: 70}) != nil {
		return nil
	}
	return buf.Bytes()
}
