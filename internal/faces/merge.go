package faces

import (
	"math"
	"slices"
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

// looks is a person as merging compares them: every face kept of them, added
// up. The sum points the way their average face does, which is all Similarity
// looks at.
type looks struct {
	id    string
	known bool
	faces int
	first float64
	sum   Descriptor
}

// add puts one more face in, all of them weighing the same.
func (k *looks) add(d Descriptor) {
	var norm float64
	for _, v := range d {
		norm += float64(v) * float64(v)
	}
	if norm == 0 || len(d) != len(k.sum) {
		return
	}
	inv := float32(1 / math.Sqrt(norm))
	for i, v := range d {
		k.sum[i] += v * inv
	}
}

// before tells whether k is the one to keep when it merges with o: named
// people first, then the best established.
func (k *looks) before(o *looks) bool {
	switch {
	case k.known != o.known:
		return k.known
	case k.faces != o.faces:
		return k.faces > o.faces
	case k.first != o.first:
		return k.first < o.first
	}
	return k.id < o.id
}

// alikePairs lists what to merge, the most alike first. After each merge the
// two count as one, with the faces of both.
func alikePairs(all []*looks, minSim float64) (pairs [][2]string) {
	// near is the most alike of those further on in the list, for each.
	type neighbour struct {
		at  int
		sim float64
	}
	near := make([]neighbour, len(all))
	compare := func(i, j int) float64 {
		if all[i].known && all[j].known {
			return -1
		}
		return Similarity(all[i].sum, all[j].sum)
	}
	find := func(i int) {
		near[i] = neighbour{-1, -1}
		for j := i + 1; j < len(all); j++ {
			if all[j] == nil {
				continue
			}
			if s := compare(i, j); s > near[i].sim {
				near[i] = neighbour{j, s}
			}
		}
	}
	for i := range all {
		find(i)
	}
	for {
		i := -1
		for k := range all {
			if all[k] != nil && near[k].at >= 0 && near[k].sim >= minSim && (i < 0 || near[k].sim > near[i].sim) {
				i = k
			}
		}
		if i < 0 {
			return pairs
		}
		j := near[i].at
		into, from := all[i], all[j]
		if from.before(into) {
			into, from = from, into
		}
		pairs = append(pairs, [2]string{from.id, into.id})
		into.faces += from.faces
		into.first = min(into.first, from.first)
		for n, v := range from.sum {
			into.sum[n] += v
		}
		all[i], all[j] = into, nil
		find(i)
		for k := range i {
			if all[k] == nil {
				continue
			}
			if near[k].at == i || near[k].at == j {
				find(k)
			} else if s := compare(k, i); s > near[k].sim {
				near[k] = neighbour{i, s}
			}
		}
		for k := i + 1; k < j; k++ {
			if all[k] != nil && near[k].at == j {
				find(k)
			}
		}
	}
}

// MergeSimilar folds unnamed clusters that are at least minSim alike into one
// another, or into a named person. Named people are never merged with each
// other. People are compared by the average of the faces kept of them. A
// single face will not do: one that is this alike to a person joins them when
// it is seen, so what is left are the clusters started by a poor picture, and
// one poor picture can also look like a stranger. minSim of 1 or more merges
// nothing.
func (l *Library) MergeSimilar(minSim float64) []Merge {
	if minSim <= 0 || minSim >= 1 {
		return nil
	}
	// Comparing takes a while, so it is done on a copy, without the lock.
	l.mu.Lock()
	all := make([]*looks, 0, len(l.people))
	for _, id := range l.sortedIDsLocked() {
		p := l.people[id]
		if len(p.Embedding) == 0 {
			continue
		}
		k := &looks{id: p.ID, known: p.Known, faces: p.FaceCount, first: p.FirstSeen, sum: make(Descriptor, len(p.Embedding))}
		k.add(p.Embedding)
		for _, a := range p.Aliases {
			k.add(a)
		}
		for _, s := range p.Samples {
			k.add(s.unpack())
		}
		all = append(all, k)
	}
	l.mu.Unlock()
	pairs := alikePairs(all, minSim)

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
