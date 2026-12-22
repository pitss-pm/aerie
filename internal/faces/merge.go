package faces

import (
	"math"
	"slices"
	"sort"
)

const (
	// maxSamples bounds the extra looks kept of one person, for merging.
	maxSamples = 6
	// maxAliases bounds the founding faces a person takes over from merges.
	maxAliases = 16
	// sampleSame is how alike a new face must be to the founding one for it
	// to teach nothing and not be kept as a sample.
	sampleSame = 0.95
)

// Merge tells that the unnamed cluster From is now part of the person Into.
type Merge struct {
	From, Into string
	Name       string
	Known      bool
}

// sample is a descriptor kept small: one signed byte per value, scaled to the
// largest. Cosine similarity does not depend on the scale.
type sample []byte

func packSample(d Descriptor) sample {
	var top float64
	for _, v := range d {
		top = max(top, math.Abs(float64(v)))
	}
	if top == 0 {
		return nil
	}
	s := make(sample, len(d))
	for i, v := range d {
		s[i] = byte(int8(math.Round(float64(v) / top * 127)))
	}
	return s
}

func (s sample) unpack() Descriptor {
	d := make(Descriptor, len(s))
	for i, v := range s {
		d[i] = float32(int8(v))
	}
	return d
}

// keepSample remembers another look of p, dropping the oldest when full.
func (p *person) keepSample(d Descriptor) {
	if Similarity(d, p.Embedding) >= sampleSame {
		return
	}
	s := packSample(d)
	if s == nil {
		return
	}
	p.Samples = append(p.Samples, s)
	if n := len(p.Samples) - maxSamples; n > 0 {
		p.Samples = slices.Delete(p.Samples, 0, n)
	}
}

// likeness is how alike d is to the founding faces of p: its own anchor and
// those of the clusters merged into it.
func (p *person) likeness(d Descriptor) float64 {
	best := Similarity(d, p.Embedding)
	for _, a := range p.Aliases {
		best = max(best, Similarity(d, a))
	}
	return best
}

// looks is a person as merging compares them.
type looks struct {
	id            string
	known         bool
	faces         int
	first         float64
	anchors, seen []Descriptor
}

// alike is the best similarity of a founding face of either one to any look
// of the other. Two samples are never compared with each other: that lets one
// poor picture join strangers.
func alike(a, b looks) float64 {
	best := -1.0
	for _, pair := range [][2]looks{{a, b}, {b, a}} {
		for _, x := range pair[0].anchors {
			for _, y := range pair[1].anchors {
				best = max(best, Similarity(x, y))
			}
			for _, y := range pair[1].seen {
				best = max(best, Similarity(x, y))
			}
		}
	}
	return best
}

// MergeSimilar folds unnamed clusters that are at least minSim alike into one
// another, or into a named person. Named people are never merged with each
// other. Every cluster folded away is directly alike to the one it joins, so
// a run of look-alikes does not chain strangers together. minSim of 1 or more
// merges nothing.
func (l *Library) MergeSimilar(minSim float64) []Merge {
	if minSim <= 0 || minSim >= 1 {
		return nil
	}
	// Comparing takes a while, so it is done on a copy, without the lock.
	// Descriptors are never changed in place.
	l.mu.Lock()
	all := make([]looks, 0, len(l.people))
	for _, p := range l.people {
		if len(p.Embedding) == 0 {
			continue
		}
		c := looks{id: p.ID, known: p.Known, faces: p.FaceCount, first: p.FirstSeen,
			anchors: append([]Descriptor{p.Embedding}, p.Aliases...)}
		for _, s := range p.Samples {
			c.seen = append(c.seen, s.unpack())
		}
		all = append(all, c)
	}
	l.mu.Unlock()

	// Named people first, then the best established clusters.
	sort.Slice(all, func(i, j int) bool {
		a, b := all[i], all[j]
		switch {
		case a.known != b.known:
			return a.known
		case a.faces != b.faces:
			return a.faces > b.faces
		case a.first != b.first:
			return a.first < b.first
		}
		return a.id < b.id
	})
	var kept []looks
	var pairs [][2]string // from, into
	for _, c := range all {
		into, best := "", minSim
		if !c.known {
			for _, k := range kept {
				if s := alike(c, k); s >= best {
					into, best = k.id, s
				}
			}
		}
		if into == "" {
			kept = append(kept, c)
			continue
		}
		pairs = append(pairs, [2]string{c.id, into})
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	var done []Merge
	for _, pair := range pairs {
		from, into := l.people[pair[0]], l.people[pair[1]]
		// Either may have been deleted or named while we were comparing.
		if from == nil || into == nil || from.Known {
			continue
		}
		l.foldLocked(from, into)
		done = append(done, Merge{From: from.ID, Into: into.ID, Name: into.Name, Known: into.Known})
	}
	if len(done) > 0 {
		l.saveLocked()
	}
	return done
}

// foldLocked moves everything known about from to into and forgets from.
func (l *Library) foldLocked(from, into *person) {
	into.FaceCount += from.FaceCount
	if from.FirstSeen != 0 && (into.FirstSeen == 0 || from.FirstSeen < into.FirstSeen) {
		into.FirstSeen = from.FirstSeen
	}
	into.LastSeen = max(into.LastSeen, from.LastSeen)
	for _, cam := range from.Cameras {
		if !slices.Contains(into.Cameras, cam) {
			into.Cameras = append(into.Cameras, cam)
		}
	}
	if into.Events == nil {
		into.Events = map[string]float64{}
	}
	for id, score := range from.Events {
		into.Events[id] = max(into.Events[id], score)
	}
	// The founding faces go along, so the next such face joins into instead
	// of starting the merged cluster over.
	into.Aliases = append(append(into.Aliases, from.Embedding), from.Aliases...)
	if n := len(into.Aliases) - maxAliases; n > 0 {
		into.Aliases = slices.Delete(into.Aliases, 0, n)
	}
	into.Samples = append(into.Samples, from.Samples...)
	if n := len(into.Samples) - maxSamples; n > 0 {
		into.Samples = slices.Delete(into.Samples, 0, n)
	}
	if len(into.Thumbnail) == 0 {
		into.Thumbnail = from.Thumbnail
	}
	var moved []Observation
	for k, o := range l.obs {
		if o.PersonID == from.ID {
			delete(l.obs, k)
			moved = append(moved, o)
		}
	}
	for _, o := range moved {
		o.PersonID = into.ID
		key := obsKey(o.Camera, o.EventID, into.ID)
		if old, ok := l.obs[key]; !ok || o.At > old.At {
			l.obs[key] = o
		}
	}
	delete(l.people, from.ID)
}
