// Package event keeps what was detected as events:
// one per tracked object, from when it started until it ended, with the best
// score, the box, the zones it was in and its picture. They live in memory and
// are dropped oldest first.
package event

import (
	"slices"
	"sync"
	"time"

	"aerie/internal/detect"
	"aerie/internal/track"
)

// Event is one tracked object.
type Event struct {
	ID            string   `json:"id"`
	Camera        string   `json:"camera"`
	Label         string   `json:"label"`
	SubLabel      *string  `json:"sub_label"`
	StartTime     float64  `json:"start_time"`
	EndTime       *float64 `json:"end_time"`
	Score         float64  `json:"score"`
	TopScore      float64  `json:"top_score"`
	FalsePositive bool     `json:"false_positive"`
	Box           [4]int   `json:"box"`
	Area          int      `json:"area"`
	Region        [4]int   `json:"region"`
	Stationary    bool     `json:"stationary"`
	Zones         []string `json:"zones"`
	EnteredZones  []string `json:"entered_zones"`
	HasClip       bool     `json:"has_clip"`
	HasSnapshot   bool     `json:"has_snapshot"`

	// Thumbnail is a small JPEG of the object, Snapshot the whole picture.
	Thumbnail []byte `json:"-"`
	Snapshot  []byte `json:"-"`
	// Clip is the range of recordings that holds the event.
	ClipStart time.Time `json:"-"`
	ClipEnd   time.Time `json:"-"`
}

// Ended reports whether the event has an end time.
func (e Event) Ended() bool { return e.EndTime != nil }

// Kind is what a message says happened.
type Kind string

const (
	Created Kind = "new"
	Update  Kind = "update"
	Ended   Kind = "end"
)

// Message tells subscribers about one event, with what it was before.
type Message struct {
	Type   Kind  `json:"type"`
	Before Event `json:"before"`
	After  Event `json:"after"`
}

// Filter chooses events from the store. Zero fields keep everything.
type Filter struct {
	Cameras []string
	Labels  []string
	Zones   []string
	After   float64 // start time, seconds
	Before  float64
	Limit   int
}

func (f Filter) keep(e Event) bool {
	match := func(list []string, v string) bool { return len(list) == 0 || slices.Contains(list, v) }
	if !match(f.Cameras, e.Camera) || !match(f.Labels, e.Label) {
		return false
	}
	if len(f.Zones) > 0 {
		any := slices.ContainsFunc(f.Zones, func(z string) bool { return slices.Contains(e.EnteredZones, z) })
		if !any {
			return false
		}
	}
	if f.After > 0 && e.StartTime < f.After || f.Before > 0 && e.StartTime > f.Before {
		return false
	}
	return true
}

// Store keeps the events of a node. It is safe for concurrent use.
type Store struct {
	mu     sync.Mutex
	events map[string]*Event
	order  []string // oldest first
	keep   int
	ttl    time.Duration
	subs   map[chan Message]bool
	now    func() time.Time
}

// New returns a store of at most keep events that drops events older than ttl
// (0 keeps them until the count does).
func New(keep int, ttl time.Duration) *Store {
	return &Store{events: map[string]*Event{}, keep: max(keep, 1), ttl: ttl, subs: map[chan Message]bool{}, now: time.Now}
}

// SetLimits changes how many events are kept and for how long.
func (s *Store) SetLimits(keep int, ttl time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.keep, s.ttl = max(keep, 1), ttl
	s.trimLocked()
}

// Subscribe returns the messages from now on, until cancel is called. A
// subscriber that falls behind misses some.
func (s *Store) Subscribe() (messages <-chan Message, cancel func()) {
	ch := make(chan Message, 32)
	s.mu.Lock()
	s.subs[ch] = true
	s.mu.Unlock()
	return ch, func() {
		s.mu.Lock()
		delete(s.subs, ch)
		s.mu.Unlock()
	}
}

func (s *Store) publishLocked(m Message) {
	for ch := range s.subs {
		select {
		case ch <- m:
		default:
		}
	}
}

// Start adds the event of a track that just started. It returns a copy.
func (s *Store) Start(camera string, tr track.Track) Event {
	s.mu.Lock()
	defer s.mu.Unlock()
	start := float64(tr.Start.UnixMilli()) / 1000
	e := &Event{ID: tr.ID, Camera: camera, Label: tr.Label, StartTime: start, Score: tr.Score, TopScore: tr.TopScore,
		Box: box(tr.Box), Area: tr.Box.Area(), Region: box(tr.Box), Zones: []string{}, EnteredZones: []string{}}
	if old, ok := s.events[e.ID]; ok {
		e = old // a restarted track keeps what was found for it
	} else {
		s.events[e.ID] = e
		s.order = append(s.order, e.ID)
	}
	c := *e
	s.trimLocked()
	s.publishLocked(Message{Type: Created, Before: c, After: c})
	return c
}

// Update merges a track's latest state into its event.
func (s *Store) Update(tr track.Track) (Event, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.events[tr.ID]
	if e == nil {
		return Event{}, false
	}
	before := *e
	e.Box, e.Area, e.Stationary = box(tr.Box), tr.Box.Area(), tr.Stationary
	e.Score, e.TopScore = tr.Score, max(e.TopScore, tr.TopScore)
	e.Zones = append([]string{}, tr.Zones...)
	for _, z := range tr.Zones {
		if !slices.Contains(e.EnteredZones, z) {
			e.EnteredZones = append(e.EnteredZones, z)
		}
	}
	s.publishLocked(Message{Type: Update, Before: before, After: *e})
	return *e, true
}

// End finishes a track's event.
func (s *Store) End(tr track.Track) (Event, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.events[tr.ID]
	if e == nil {
		return Event{}, false
	}
	before := *e
	if e.EndTime == nil {
		end := float64(tr.Updated.UnixMilli()) / 1000
		e.EndTime = &end
	}
	e.Score, e.TopScore = tr.Score, max(e.TopScore, tr.TopScore)
	s.publishLocked(Message{Type: Ended, Before: before, After: *e})
	return *e, true
}

// SetPicture gives an event its thumbnail and snapshot, which also makes them
// available over the API.
func (s *Store) SetPicture(id string, thumbnail, snapshot []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.events[id]; e != nil {
		e.Thumbnail, e.Snapshot = thumbnail, snapshot
		e.HasSnapshot = len(snapshot) > 0
	}
}

// SetClip says whether the recordings hold the event, and where.
func (s *Store) SetClip(id string, has bool, start, end time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.events[id]; e != nil {
		e.HasClip, e.ClipStart, e.ClipEnd = has, start, end
	}
}

// Get returns one event.
func (s *Store) Get(id string) (Event, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.events[id]
	if !ok {
		return Event{}, false
	}
	return *e, true
}

// List returns the events that pass the filter, newest first.
func (s *Store) List(f Filter) []Event {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Event{}
	for i := len(s.order) - 1; i >= 0; i-- {
		if e := s.events[s.order[i]]; e != nil && f.keep(*e) {
			out = append(out, *e)
			if f.Limit > 0 && len(out) == f.Limit {
				break
			}
		}
	}
	return out
}

// Delete removes an event, keeping its recordings.
func (s *Store) Delete(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.events[id]; !ok {
		return false
	}
	delete(s.events, id)
	s.order = slices.DeleteFunc(s.order, func(v string) bool { return v == id })
	return true
}

// trimLocked drops the oldest events beyond the count and the age.
func (s *Store) trimLocked() {
	for len(s.order) > s.keep {
		delete(s.events, s.order[0])
		s.order = s.order[1:]
	}
	if s.ttl > 0 {
		oldest := s.now().Add(-s.ttl).UnixMilli()
		for len(s.order) > 0 {
			e := s.events[s.order[0]]
			if e != nil && int64(e.StartTime*1000) >= oldest {
				break
			}
			delete(s.events, s.order[0])
			s.order = s.order[1:]
		}
	}
}

// Len is how many events are kept.
func (s *Store) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.order)
}

func box(b detect.Box) [4]int { return [4]int{b.X1, b.Y1, b.X2, b.Y2} }
