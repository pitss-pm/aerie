// Package track follows detected objects from frame to frame, like the
// Norfair tracker: a detection close enough to a track updates it, a track
// that goes unseen for long enough ends, and every track gets an ID.
package track

import (
	"crypto/rand"
	"encoding/hex"
	"math"
	"sort"
	"time"

	"aerie/internal/detect"
)

// Config is how a tracker behaves.
type Config struct {
	// MaxDisappeared is how many updates a track may be missing before it ends.
	MaxDisappeared int
	// MinInitialized is how many times a track must be seen before it starts.
	MinInitialized int
	// Threshold is the largest distance that still matches.
	Threshold float64
	// Stationary is how long a box may stay in place to be called stationary,
	// and StationaryIoU how much it must overlap its own history for that.
	Stationary    time.Duration
	StationaryIoU float64
}

// DefaultConfig follows the standard defaults for 5 fps.
func DefaultConfig() Config {
	return Config{MaxDisappeared: 10, MinInitialized: 2, Threshold: 2.5,
		Stationary: 10 * time.Second, StationaryIoU: 0.6}
}

// ChangeType says what happened to a track.
type ChangeType int

const (
	Started ChangeType = iota
	Updated
	Ended
)

func (c ChangeType) String() string {
	switch c {
	case Started:
		return "start"
	case Updated:
		return "update"
	default:
		return "end"
	}
}

// Track is one object followed through the video.
type Track struct {
	ID         string
	Label      string
	Box        detect.Box // where it was last seen
	Estimate   detect.Box // where it is expected now
	Score      float64    // median of the last scores
	TopScore   float64
	Hits       int
	Misses     int
	Start      time.Time
	Updated    time.Time
	Stationary bool
	// Zones are the configured zones the box is in now.
	Zones   []string
	History []detect.Box // recent boxes, oldest first

	scores []float64
	seen   []seeing
	kf     [4]kalman // x1, y1, x2, y2
}

// seeing is a box with when it was seen, for telling what stayed in place.
type seeing struct {
	at  time.Time
	box detect.Box
}

// clone copies a track so that a change can be kept while it goes on.
func (tr *Track) clone() Track {
	c := *tr
	c.scores = append([]float64(nil), tr.scores...)
	c.Zones = append([]string(nil), tr.Zones...)
	c.History = append([]detect.Box(nil), tr.History...)
	c.seen = append([]seeing(nil), tr.seen...)
	return c
}

// Change is a track that started, was updated or ended.
type Change struct {
	Type  ChangeType
	Track Track // a copy, safe to keep
}

// Tracker follows all objects of one camera. It is not safe for concurrent use.
type Tracker struct {
	cfg    Config
	tracks map[string]*Track
	now    time.Time
}

// New returns a tracker.
func New(cfg Config) *Tracker { return &Tracker{cfg: cfg, tracks: map[string]*Track{}} }

// Tracks returns a copy of the live tracks, by ID.
func (t *Tracker) Tracks() map[string]Track {
	out := make(map[string]Track, len(t.tracks))
	for id, tr := range t.tracks {
		out[id] = *tr
	}
	return out
}

// Update matches the detections of one picture to the tracks and returns what
// changed, oldest track first.
func (t *Tracker) Update(at time.Time, dets []detect.Detection) []Change {
	var changes []Change
	dt := 1.0
	if !t.now.IsZero() {
		dt = max(at.Sub(t.now).Seconds(), 1e-3)
	}
	t.now = at

	// Predict where every track is now.
	ids := make([]string, 0, len(t.tracks))
	for id := range t.tracks {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		tr := t.tracks[id]
		p := [4]float64{}
		for i := range tr.kf {
			p[i] = tr.kf[i].predict(dt)
		}
		tr.Estimate = detect.Box{X1: int(math.Round(p[0])), Y1: int(math.Round(p[1])), X2: int(math.Round(p[2])), Y2: int(math.Round(p[3]))}
	}

	// All plausible pairs, closest first.
	type pair struct {
		id  string
		det int
		d   float64
	}
	var pairs []pair
	for _, id := range ids {
		tr := t.tracks[id]
		for j, d := range dets {
			if d.Label != tr.Label {
				continue
			}
			if dist := distance(d.Box, tr.Estimate); dist < t.cfg.Threshold {
				pairs = append(pairs, pair{id, j, dist})
			}
		}
	}
	sort.Slice(pairs, func(i, j int) bool { return pairs[i].d < pairs[j].d })

	usedTrack, usedDet := map[string]bool{}, map[int]bool{}
	for _, p := range pairs {
		if usedTrack[p.id] || usedDet[p.det] {
			continue
		}
		usedTrack[p.id], usedDet[p.det] = true, true
		tr := t.tracks[p.id]
		changes = append(changes, t.hit(tr, at, dets[p.det])...)
	}
	// Tracks that were not seen.
	for _, id := range ids {
		if usedTrack[id] {
			continue
		}
		tr := t.tracks[id]
		tr.Misses++
		if tr.Misses > t.cfg.MaxDisappeared {
			changes = append(changes, Change{Type: Ended, Track: tr.clone()})
			delete(t.tracks, id)
		}
	}
	// New objects.
	for j, d := range dets {
		if usedDet[j] {
			continue
		}
		changes = append(changes, t.add(at, d)...)
	}
	return changes
}

// hit updates a track with a detection.
func (t *Tracker) hit(tr *Track, at time.Time, d detect.Detection) []Change {
	tr.Box, tr.Misses, tr.Updated = d.Box, 0, at
	tr.Hits++
	tr.scores = append(tr.scores, d.Score)
	if len(tr.scores) > 10 {
		tr.scores = tr.scores[len(tr.scores)-10:]
	}
	tr.Score = median(tr.scores)
	tr.TopScore = max(tr.TopScore, tr.Score)
	for i, v := range [4]int{d.Box.X1, d.Box.Y1, d.Box.X2, d.Box.Y2} {
		tr.kf[i].update(float64(v), 3.4)
	}
	tr.History = append(tr.History, d.Box)
	if len(tr.History) > 300 {
		tr.History = tr.History[len(tr.History)-300:]
	}
	tr.seen = append(tr.seen, seeing{at, d.Box})
	if keep := int(t.cfg.Stationary.Seconds()) + 10; keep > 0 && len(tr.seen) > keep {
		tr.seen = tr.seen[len(tr.seen)-keep:]
	}
	tr.stationary(t.cfg)

	typ := Updated
	if tr.Hits == t.cfg.MinInitialized {
		typ = Started
	}
	if tr.Hits < t.cfg.MinInitialized {
		return nil // not an event yet
	}
	return []Change{{Type: typ, Track: tr.clone()}}
}

// stationary marks a track whose box barely moved for a while: it overlaps
// where it was cfg.Stationary ago.
func (tr *Track) stationary(cfg Config) {
	tr.Stationary = false
	if cfg.Stationary <= 0 || tr.Updated.Sub(tr.Start) < cfg.Stationary {
		return
	}
	cutoff := tr.Updated.Add(-cfg.Stationary)
	for i := len(tr.seen) - 1; i >= 0; i-- {
		if tr.seen[i].at.After(cutoff) {
			continue
		}
		tr.Stationary = tr.seen[i].box.IoU(tr.Box) >= cfg.StationaryIoU
		return
	}
}

func (t *Tracker) add(at time.Time, d detect.Detection) []Change {
	tr := &Track{ID: NewID(), Label: d.Label, Box: d.Box, Estimate: d.Box, Score: d.Score, TopScore: d.Score,
		Hits: 1, Start: at, Updated: at, scores: []float64{d.Score}, History: []detect.Box{d.Box}}
	for i, v := range [4]int{d.Box.X1, d.Box.Y1, d.Box.X2, d.Box.Y2} {
		tr.kf[i] = newKalman(float64(v))
	}
	tr.seen = []seeing{{at, d.Box}}
	t.tracks[tr.ID] = tr
	if t.cfg.MinInitialized <= 1 {
		return []Change{{Type: Started, Track: tr.clone()}}
	}
	return nil
}

// median of a non-empty list.
func median(v []float64) float64 {
	s := append([]float64(nil), v...)
	sort.Float64s(s)
	n := len(s)
	if n%2 == 1 {
		return s[n/2]
	}
	return (s[n/2-1] + s[n/2]) / 2
}

// distance: the shift of the bottom centre relative to the size,
// plus the change in width and height.
func distance(d, e detect.Box) float64 {
	dw, dh := max(d.X2-d.X1, 1), max(d.Y2-d.Y1, 1)
	ew, eh := max(e.X2-e.X1, 1), max(e.Y2-e.Y1, 1)
	dx := (float64(d.X1+d.X2)/2 - float64(e.X1+e.X2)/2) / float64(ew)
	dy := (float64(d.Y2) - float64(e.Y2)) / float64(eh)
	wr := float64(max(dw, ew))/float64(min(dw, ew)) - 1
	hr := float64(max(dh, eh))/float64(min(dh, eh)) - 1
	return math.Sqrt(dx*dx + dy*dy + wr*wr + hr*hr)
}

// NewID returns a random 32 character hex ID, like the one given to an
// event.
func NewID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return time.Now().Format("20060102150405.000000000")
	}
	return hex.EncodeToString(b[:])
}

// kalman is a two state (position, speed) filter for one coordinate.
type kalman struct{ p, v, p00, p01, p11 float64 }

func newKalman(z float64) kalman { return kalman{p: z, p00: 1, p11: 1} }

// predict moves the estimate forward by dt seconds and returns the position.
func (k *kalman) predict(dt float64) float64 {
	// x = F x, P = F P F' + Q
	k.p += k.v * dt
	q := 0.01 * dt
	k.p00 += dt*(2*k.p01+dt*k.p11) + q
	k.p01 += dt * k.p11
	k.p11 += q
	return k.p
}

// update corrects the estimate with a measurement, r being its noise.
func (k *kalman) update(z, r float64) {
	y := z - k.p
	s := k.p00 + r
	k0, k1 := k.p00/s, k.p01/s
	k.p += k0 * y
	k.v += k1 * y
	p00, p01, p11 := k.p00, k.p01, k.p11
	k.p00 = (1 - k0) * p00
	k.p01 = (1 - k0) * p01
	k.p11 = p11 - k1*p01
}
