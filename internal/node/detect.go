package node

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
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
	return cam.Motion.On() && n.MotionOn() && n.detectionRuns() && n.CameraDetectionOn(name)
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
	defer n.applyPower()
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
	if !n.detectionRuns() || !extras.DetectionOn() || !extras.EventsOn() || !extras.CameraOn(camera) {
		return
	}
	pool := n.Pool()
	cam, ok := pool.Cameras[camera]
	if !ok || !cam.Detection.On() || !cam.Detection.EventsOn() {
		return
	}
	n.events.SetLimits(cam.Detection.Keep, cam.Detection.Retain.D())

	if n.detectorUp() {
		job := objectJob{at: at, frame: append([]byte(nil), frame...), w: w, h: h, boxes: append([]motion.Box(nil), boxes...)}
		select {
		case n.objectQueue(camera) <- job:
		default: // still busy with an earlier picture
		}
		return
	}
	n.motionDetections(camera, at, frame, w, h, boxes)
}

// motionDetections takes the motion boxes themselves as what was found, which
// is all there is without an object detector.
func (n *Node) motionDetections(camera string, at time.Time, frame []byte, w, h int, boxes []motion.Box) {
	extras := n.Extras()
	cam := n.Pool().Cameras[camera]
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
	n.follow(camera, at, frame, w, h, dets)
}

// follow matches what was found in a picture to the tracks and keeps the
// tracks as events, with the clearest picture seen of each.
func (n *Node) follow(camera string, at time.Time, frame []byte, w, h int, dets []detect.Detection) {
	tracker := n.trackerFor(camera)
	n.trackMu.Lock()
	changes := tracker.Update(at, dets)
	n.trackMu.Unlock()
	for _, change := range changes {
		tr := change.Track
		if change.Type == track.Ended {
			n.bestForget(tr.ID)
			n.trackMu.Lock()
			delete(n.looks, tr.ID)
			n.trackMu.Unlock()
			e, ok := n.events.End(tr)
			if !ok {
				n.faceForget(tr.ID)
				continue
			}
			n.events.SetClip(e.ID, false, tr.Start, tr.Updated)
			n.faceForget(e.ID)
			if facesLookAt(e.Label) {
				n.enqueueFace(camera, e.ID, at, frame, w, h)
			}
			continue
		}
		e, ok := n.events.Update(tr)
		if !ok {
			// An object is only an event once the detector is sure of it.
			if tr.Label != "motion" && tr.TopScore < n.cfg.Node.Detector.Threshold {
				continue
			}
			e = n.events.Start(camera, tr)
			n.faceMark(e.ID, at)
			if facesLookAt(e.Label) {
				n.enqueueFace(camera, e.ID, at, frame, w, h)
			}
		} else if n.faceDue(e.ID, at) && facesLookAt(e.Label) {
			n.enqueueFace(camera, e.ID, at, frame, w, h)
		}
		if tr.Misses == 0 && tr.Label == "person" {
			n.lookAt(tr.ID, at, frameOf(frame, w, h), tr.Box)
		}
		if tr.Misses == 0 && n.better(e.ID, tr.Score) {
			img := imageOf(frameOf(frame, w, h))
			n.events.SetPicture(e.ID, jpegOf(img, around(tr.Box)), jpegOf(img, img.Bounds()))
		}
	}
}

// personsSeen is how long a person stays counted after last being seen; an
// object that keeps still is looked at once every idleLook.
const personsSeen = 3 * time.Second

// persons is how many people the object detector sees on a camera now.
func (n *Node) persons(camera string, now time.Time) int { return len(n.inView(camera, now)) }

// inView lists the tracks of the people on a camera now.
func (n *Node) inView(camera string, now time.Time) []string {
	n.trackMu.Lock()
	defer n.trackMu.Unlock()
	tracker := n.trackers[camera]
	if tracker == nil {
		return nil
	}
	var ids []string
	for id, t := range tracker.Tracks() {
		if t.Label == "person" && t.Hits >= track.DefaultConfig().MinInitialized &&
			t.TopScore >= n.cfg.Node.Detector.Threshold && now.Sub(t.Updated) < personsSeen {
			ids = append(ids, id)
		}
	}
	return ids
}

// known tags the identified people on a camera now; see identities.
func (n *Node) known(camera string, now time.Time) []string {
	return n.identities(now)[camera]
}

// identities tags the people on this node's cameras who can be told apart, by
// face or by appearance, so that someone seen by several cameras of a group is
// counted once. Faces that were not named are left out: one person can have
// several such clusters.
func (n *Node) identities(now time.Time) map[string][]string {
	n.trackMu.Lock()
	cameras := make([]string, 0, len(n.trackers))
	for camera := range n.trackers {
		cameras = append(cameras, camera)
	}
	n.trackMu.Unlock()
	var seen []sighting
	for _, camera := range cameras {
		for _, id := range n.inView(camera, now) {
			s := sighting{camera: camera, track: id}
			if e, ok := n.events.Get(id); ok { // an event has the ID of its track
				name, best := "", 0.0
				for _, f := range e.Faces {
					if f.Known && f.Name != "" && f.Score >= best {
						name, best = f.Name, f.Score
					}
				}
				if name != "" {
					s.name = n.personTag(name)
				}
			}
			n.trackMu.Lock()
			s.vec = n.looks[id].vec
			n.trackMu.Unlock()
			seen = append(seen, s)
		}
	}
	return match(seen, n.cfg.Node.Detector.SamePerson)
}

// personTag stands for a name in heartbeats, which anyone on the network can
// read. It is the same on every node of the mesh, whose libraries give one
// person different IDs.
func (n *Node) personTag(name string) string {
	b := []byte("person:" + strings.ToLower(strings.TrimSpace(name)))
	if n.mesh != nil {
		return hex.EncodeToString(n.mesh.Keys().Sign(b)[:8])
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:8])
}

// facesLookAt tells whether an event of this kind can show a face.
func facesLookAt(label string) bool { return label == "person" || label == "motion" }

// better tells whether a score is clearly above that of the event's picture,
// and remembers it.
func (n *Node) better(id string, score float64) bool {
	n.trackMu.Lock()
	defer n.trackMu.Unlock()
	if best, ok := n.best[id]; ok && score < best+0.02 {
		return false
	}
	n.best[id] = score
	return true
}

func (n *Node) bestForget(id string) {
	n.trackMu.Lock()
	delete(n.best, id)
	n.trackMu.Unlock()
}
