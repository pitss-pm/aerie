package node

import (
	"context"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"aerie/internal/detect"
	"aerie/internal/event"
	"aerie/internal/faces"
)

const (
	// faceQueueSize bounds the frames waiting for the face worker. When the
	// worker falls behind, newer frames are dropped rather than blocking the
	// motion loop or growing memory without limit.
	faceQueueSize = 32
	// faceUpdateEvery is how often an ongoing event's frame is looked at for
	// faces, so a person standing still is refreshed without re-analysing
	// every motion frame.
	faceUpdateEvery = 2 * time.Second
	// faceMergeEvery is how often alike unnamed faces are merged.
	faceMergeEvery = 15 * time.Minute
)

// faceJob is one frame copied for asynchronous face work.
type faceJob struct {
	camera  string
	eventID string
	at      time.Time
	frame   []byte // luma plane, owned by the job
	w, h    int
}

// initFaces opens the face library next to the settings file (so it survives
// a restart when settings persist) and starts the single face worker.
func (n *Node) initFaces(settingsFile string) {
	path := ""
	if settingsFile != "" {
		path = filepath.Join(filepath.Dir(settingsFile), "faces.json")
	}
	n.faceLib = faces.NewLibrary(path)
	n.faceQ = make(chan faceJob, faceQueueSize)
	n.faceLast = map[string]time.Time{}
	go n.faceLoop()
}

// faceLoop processes queued frames one at a time, away from the motion loop.
func (n *Node) faceLoop() {
	for job := range n.faceQ {
		n.facesOf(job)
	}
}

// facesOf looks for the faces of an event in a full size picture, inside the
// person it is of, and keeps that picture as the event's snapshot. Without
// video to decode it uses the small picture that was analysed.
func (n *Node) facesOf(job faceJob) {
	e, ok := n.events.Get(job.eventID)
	if !ok {
		return
	}
	f, ok := n.sharpFrame(job.camera)
	if !ok {
		f = detect.Frame{W: job.w, H: job.h, Y: job.frame}
		n.facesIn(job, f, detect.Box{X2: f.W, Y2: f.H})
		return
	}
	if e.Label != "person" || !n.detectorUp() {
		n.facesIn(job, f, detect.Box{X2: f.W, Y2: f.H})
		return
	}
	person, ok := n.personIn(f, e.Box, job.w, job.h)
	if !ok {
		return // no longer in the picture
	}
	img := imageOf(f)
	n.events.SetPicture(e.ID, jpegOf(img, around(person)), jpegOf(img, img.Bounds()))
	// The face is in the upper part of a person.
	upper := person
	upper.Y2 = person.Y1 + (person.Y2-person.Y1)*3/5
	n.facesIn(job, f, upper)
}

// facesIn looks for faces inside box of a picture and records them.
func (n *Node) facesIn(job faceJob, f detect.Frame, box detect.Box) {
	sens := n.Extras().Sensitivity.Effective()
	if inputs, ok := n.neuralFaces(f, box, sens.FaceMinSize); ok {
		n.recognize(job.camera, job.eventID, job.at, inputs)
		return
	}
	box = box.Clamp(f.W, f.H)
	w, h := box.X2-box.X1, box.Y2-box.Y1
	if box.Empty() {
		return
	}
	crop := make([]byte, w*h)
	for y := range h {
		copy(crop[y*w:(y+1)*w], f.Y[(box.Y1+y)*f.W+box.X1:])
	}
	n.ProcessFaces(job.camera, job.eventID, job.at, crop, w, h)
}

// personIn finds the person of an event again in a sharper picture: the one
// nearest to where the event last saw them.
func (n *Node) personIn(f detect.Frame, box [4]int, w, h int) (detect.Box, bool) {
	sx, sy := float64(f.W)/float64(w), float64(f.H)/float64(h)
	was := detect.Box{X1: int(float64(box[0]) * sx), Y1: int(float64(box[1]) * sy), X2: int(float64(box[2]) * sx), Y2: int(float64(box[3]) * sy)}
	side := max(f.H, max(was.X2-was.X1, was.Y2-was.Y1)*2)
	x := max(0, min((was.X1+was.X2)/2-side/2, f.W-side))
	y := (f.H - side) / 2
	found, err := n.detector.Find(context.Background(), f, x, y, side)
	if err != nil {
		return detect.Box{}, false
	}
	var best detect.Box
	score := -1.0
	for _, d := range found {
		if d.Label == "person" && d.Score >= n.cfg.Node.Detector.MinScore && d.Box.IoU(was)+d.Score/10 > score {
			best, score = d.Box, d.Box.IoU(was)+d.Score/10
		}
	}
	return best, score >= 0
}

// enqueueFace copies the luma plane and queues it for the face worker. The
// motion decoder reuses its frame buffer, so the copy is required; the send
// never waits, keeping the motion loop free.
func (n *Node) enqueueFace(camera, eventID string, at time.Time, frame []byte, w, h int) {
	if w <= 0 || h <= 0 || len(frame) < w*h || n.faceQ == nil {
		return
	}
	if len(n.faceQ) >= cap(n.faceQ) {
		return
	}
	luma := append([]byte(nil), frame[:w*h]...)
	select {
	case n.faceQ <- faceJob{camera: camera, eventID: eventID, at: at, frame: luma, w: w, h: h}:
	default:
	}
}

// faceMark records when an event's picture was last queued for faces.
func (n *Node) faceMark(eventID string, at time.Time) {
	n.faceMu.Lock()
	n.faceLast[eventID] = at
	n.faceMu.Unlock()
}

// faceForget drops an ended event's throttle entry.
func (n *Node) faceForget(eventID string) {
	n.faceMu.Lock()
	delete(n.faceLast, eventID)
	n.faceMu.Unlock()
}

// faceDue reports whether an ongoing event may be looked at again: at most
// once every faceUpdateEvery.
func (n *Node) faceDue(eventID string, at time.Time) bool {
	n.faceMu.Lock()
	defer n.faceMu.Unlock()
	if last, ok := n.faceLast[eventID]; ok && at.Sub(last) < faceUpdateEvery {
		return false
	}
	n.faceLast[eventID] = at
	return true
}

// ProcessFaces finds faces in a luma frame, matches them against the face
// library and links the matches to an event. It is synchronous and safe for
// concurrent use; tests call it directly while the node's worker calls it
// for queued event frames.
func (n *Node) ProcessFaces(camera, eventID string, at time.Time, frame []byte, w, h int) []event.Face {
	if w <= 0 || h <= 0 || len(frame) < w*h {
		return nil
	}
	if _, ok := n.events.Get(eventID); !ok {
		return nil
	}
	sens := n.Extras().Sensitivity.Effective()
	luma := frame[:w*h]
	dets := faces.DetectGray(luma, w, h, sens.FaceMinSize)
	if len(dets) == 0 {
		return nil
	}
	inputs := make([]faces.FaceInput, 0, len(dets))
	for _, d := range dets {
		emb := faces.EmbedGray(luma, w, h, d.Box)
		if len(emb) == 0 {
			continue
		}
		inputs = append(inputs, faces.FaceInput{
			Embedding: emb,
			Thumbnail: faces.ThumbnailGray(luma, w, h, d.Box, faces.ThumbnailSize),
		})
	}
	return n.recognize(camera, eventID, at, inputs)
}

// recognize matches faces against the library and links them to the event.
func (n *Node) recognize(camera, eventID string, at time.Time, inputs []faces.FaceInput) []event.Face {
	if len(inputs) == 0 {
		return nil
	}
	if _, ok := n.events.Get(eventID); !ok {
		return nil
	}
	sens := n.Extras().Sensitivity.Effective()
	// The match and its link to the event must not straddle a merge.
	n.faceLinks.Lock()
	defer n.faceLinks.Unlock()
	matches := n.faceLib.Recognize(camera, eventID, at, inputs, sens.PeopleMinSimilarity)
	if len(matches) == 0 {
		return nil
	}
	out := make([]event.Face, 0, len(matches))
	for _, m := range matches {
		out = append(out, event.Face{PersonID: m.PersonID, Name: m.Name, Known: m.Known, Score: m.Score})
	}
	n.events.MergeFaces(eventID, out)
	return out
}

// mergeFacesLoop merges alike faces now and then until ctx ends.
func (n *Node) mergeFacesLoop(ctx context.Context) {
	t := time.NewTicker(faceMergeEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			n.MergeFaces()
		}
	}
}

// MergeFaces folds unnamed face clusters into the people they are alike
// enough to, points their events at them and tells how many it folded away.
func (n *Node) MergeFaces() int {
	minSim := n.Extras().Sensitivity.Effective().FaceMergeSimilarity
	n.faceLinks.Lock()
	defer n.faceLinks.Unlock()
	merged := n.faceLib.MergeSimilar(minSim)
	for _, m := range merged {
		n.events.MergePerson(m.From, m.Into, m.Name, m.Known)
	}
	if len(merged) > 0 {
		n.log.Info("merged alike faces", "merged", len(merged), "similarity", minSim)
	}
	return len(merged)
}

// FaceLibrary returns the face library keeping known people and unknown
// clusters.
func (n *Node) FaceLibrary() *faces.Library { return n.faceLib }

// RenameFace names a cluster (or renames a known person) and updates the
// events showing them. A blank name is rejected.
func (n *Node) RenameFace(id, name string) (faces.PersonSummary, bool) {
	name = strings.TrimSpace(name)
	if name == "" {
		return faces.PersonSummary{}, false
	}
	s, ok := n.faceLib.Rename(id, name)
	if !ok {
		return faces.PersonSummary{}, false
	}
	n.events.RenamePerson(id, name, true)
	return s, true
}

// DeleteFace removes a person or cluster and its links from events.
func (n *Node) DeleteFace(id string) bool {
	if !n.faceLib.Delete(id) {
		return false
	}
	n.events.RemovePerson(id)
	return true
}

// EnrollFace adds a known person from an image's embedding and thumbnail.
func (n *Node) EnrollFace(name string, emb faces.Descriptor, thumb []byte, at time.Time) faces.PersonSummary {
	return n.faceLib.Enroll(name, emb, thumb, at)
}

// People returns who is on the cameras and camera groups now.
func (n *Node) People() faces.PeopleReport { return n.PeopleAt(time.Now()) }

// PeopleAt evaluates the people counter as of now, which tests use to step
// across the observation window without sleeping.
func (n *Node) PeopleAt(now time.Time) faces.PeopleReport {
	extras := n.Extras()
	sens := extras.Sensitivity.Effective()
	pool := n.Pool()
	cams := make([]string, 0, len(pool.Cameras))
	for name := range pool.Cameras {
		cams = append(cams, name)
	}
	sort.Strings(cams)
	groups := make(map[string][]string, len(extras.Groups))
	for name, list := range extras.Groups {
		groups[name] = append([]string(nil), list...)
	}
	return n.faceLib.People(faces.PeopleConfig{
		Enabled:       extras.PeopleOn(),
		Now:           now,
		Window:        time.Duration(sens.PeopleWindowSeconds) * time.Second,
		MinSimilarity: sens.PeopleMinSimilarity,
		Cameras:       cams,
		Groups:        groups,
	})
}
