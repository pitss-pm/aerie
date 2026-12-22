package node

import (
	"cmp"
	"context"
	"math"
	"slices"
	"time"

	"aerie/internal/detect"
)

// Telling people apart across cameras. The detector's re-identification model
// turns the picture of a person into a fingerprint; tracks with alike
// fingerprints on different cameras are one person. Fingerprints stay in this
// node's memory: heartbeats carry only tags, so people are matched between the
// cameras of one machine, and by name between machines.

const (
	// lookEvery is how often a track's fingerprint is renewed.
	lookEvery = 2 * time.Second
	// lookMinHeight is the least height of a person, in pixels of the analysed
	// picture, worth a fingerprint: smaller ones all look alike.
	lookMinHeight = 48
)

// look is what a person on a track looks like.
type look struct {
	at  time.Time
	vec []float32 // unit length
}

// lookDue tells whether a track needs a new fingerprint.
func (n *Node) lookDue(id string, at time.Time) bool {
	n.trackMu.Lock()
	defer n.trackMu.Unlock()
	return at.Sub(n.looks[id].at) >= lookEvery
}

// setLook remembers a track's fingerprint, blended with the ones before it so
// that one bad picture matters less.
func (n *Node) setLook(id string, at time.Time, vec []float32) {
	n.trackMu.Lock()
	defer n.trackMu.Unlock()
	if old := n.looks[id].vec; len(old) == len(vec) {
		for i := range vec {
			vec[i] = 0.7*old[i] + 0.3*vec[i]
		}
	}
	if unit(vec) {
		n.looks[id] = look{at: at, vec: vec}
	}
}

// lookAt takes a fingerprint of a person just detected, when one is due.
func (n *Node) lookAt(id string, at time.Time, f detect.Frame, box detect.Box) {
	if n.detector == nil || box.Y2-box.Y1 < lookMinHeight || !n.lookDue(id, at) {
		return
	}
	vec, err := n.detector.Embed(context.Background(), f, box)
	if err != nil {
		return // no model, or the detector is busy: the person stays unmatched
	}
	n.setLook(id, at, vec)
}

// unit scales a vector to length one, and reports false for a zero one.
func unit(v []float32) bool {
	sum := 0.0
	for _, x := range v {
		sum += float64(x) * float64(x)
	}
	if sum == 0 {
		return false
	}
	k := float32(1 / math.Sqrt(sum))
	for i := range v {
		v[i] *= k
	}
	return true
}

func similarity(a, b []float32) float64 {
	if len(a) == 0 || len(a) != len(b) {
		return -1
	}
	sum := 0.0
	for i := range a {
		sum += float64(a[i]) * float64(b[i])
	}
	return sum
}

// sighting is a person in view of one camera.
type sighting struct {
	camera, track string
	name          string // tag of the name, "" if not known by face
	vec           []float32
}

// match tags the sightings so that those of one person share a tag. Named
// people take their name's tag; the rest a tag starting with "~", which only
// means something on this node. Sightings without name or fingerprint get
// none. One camera never sees a person twice, so two of its sightings are
// never matched.
func match(seen []sighting, threshold float64) map[string][]string {
	// Named ones first, so that others can join them; then a steady order.
	slices.SortFunc(seen, func(a, b sighting) int {
		if (a.name == "") != (b.name == "") {
			if a.name != "" {
				return -1
			}
			return 1
		}
		return cmp.Compare(a.track, b.track)
	})
	type person struct {
		tag     string
		named   bool
		cameras map[string]bool
		vecs    [][]float32
	}
	var people []*person
	out := map[string][]string{}
	for _, s := range seen {
		if s.name == "" && s.vec == nil {
			continue
		}
		var to *person
		best := threshold
		for _, p := range people {
			if p.cameras[s.camera] || (s.name != "" && p.named && p.tag != s.name) {
				continue
			}
			if s.name != "" && p.named {
				to = p
				break
			}
			for _, v := range p.vecs {
				if sim := similarity(s.vec, v); sim >= best {
					to, best = p, sim
				}
			}
		}
		if to == nil {
			to = &person{tag: "~" + s.track, cameras: map[string]bool{}}
			if s.name != "" {
				to.tag, to.named = s.name, true
			}
			people = append(people, to)
		}
		to.cameras[s.camera] = true
		if s.vec != nil {
			to.vecs = append(to.vecs, s.vec)
		}
		out[s.camera] = append(out[s.camera], to.tag)
	}
	for camera := range out {
		slices.Sort(out[camera])
		out[camera] = slices.Compact(out[camera])
	}
	return out
}
