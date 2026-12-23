// Package event keeps what was detected as events:
// one per tracked object, from when it started until it ended, with the best
// score, the box, the zones it was in and its picture. They live in memory and
// are dropped oldest first.
package event

import (
	"cmp"
	"slices"
	"strings"
	"sync"
	"time"

	"aerie/internal/detect"
	"aerie/internal/track"
)

// Face is a person matched in an event's picture.
type Face struct {
	PersonID string  `json:"person_id"`
	Name     string  `json:"name"`
	Known    bool    `json:"known"`
	Score    float64 `json:"score"`
}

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
	// Faces are the people matched in the event's picture, strongest match
	// first. It is omitted when nobody was matched.
	Faces []Face `json:"faces,omitempty"`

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
	Cameras     []string
	Labels      []string
	Zones       []string
	SubLabels   []string
	Face        string  // only events with a face matched to this person
	After       float64 // start time, seconds
	Before      float64
	MinScore    *float64 // top score, 0..1
	MaxScore    *float64
	HasClip     *bool
	HasSnapshot *bool
	SortField   string // time (default), score, camera, label
	SortOrder   string // desc (default for time/score), asc (default for camera/label)
	Offset      int
	Limit       int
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
	if len(f.SubLabels) > 0 {
		if e.SubLabel == nil || !slices.Contains(f.SubLabels, *e.SubLabel) {
			return false
		}
	}
	if f.Face != "" && !slices.ContainsFunc(e.Faces, func(x Face) bool { return x.PersonID == f.Face }) {
		return false
	}
	if f.After > 0 && e.StartTime < f.After || f.Before > 0 && e.StartTime > f.Before {
		return false
	}
	if f.MinScore != nil && e.TopScore < *f.MinScore {
		return false
	}
	if f.MaxScore != nil && e.TopScore > *f.MaxScore {
		return false
	}
	if f.HasClip != nil && e.HasClip != *f.HasClip {
		return false
	}
	if f.HasSnapshot != nil && e.HasSnapshot != *f.HasSnapshot {
		return false
	}
	return true
}

// compareEvents orders two events for a sort field and order. Ties go to the
// newer event, then the id, so a page boundary is stable between queries.
func compareEvents(a, b Event, field, order string) int {
	dir := 1
	if order != "asc" {
		dir = -1
	}
	var primary int
	switch field {
	case "score":
		primary = cmpFloat(a.TopScore, b.TopScore)
	case "camera":
		primary = strings.Compare(strings.ToLower(a.Camera), strings.ToLower(b.Camera))
	case "label":
		primary = strings.Compare(strings.ToLower(a.Label), strings.ToLower(b.Label))
		if primary == 0 {
			primary = strings.Compare(strings.ToLower(subLabel(a)), strings.ToLower(subLabel(b)))
		}
	default:
		primary = cmpFloat(a.StartTime, b.StartTime)
	}
	if primary != 0 {
		return primary * dir
	}
	if c := cmpFloat(b.StartTime, a.StartTime); c != 0 {
		return c
	}
	return strings.Compare(a.ID, b.ID)
}

func cmpFloat(a, b float64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}

func subLabel(e Event) string {
	if e.SubLabel == nil {
		return ""
	}
	return *e.SubLabel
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
	// covered tells whether the recordings hold a time range.
	covered func(camera string, from, to time.Time) bool
	changes uint64
}

// New returns a store of at most keep events that drops events older than ttl
// (0 keeps them until the count does).
func New(keep int, ttl time.Duration) *Store {
	return &Store{events: map[string]*Event{}, keep: max(keep, 1), ttl: ttl, subs: map[chan Message]bool{}, now: time.Now}
}

// OnCovered sets how the store learns whether an event can be played: it is
// asked each time, as recordings arrive and are deleted. f must not use the
// store.
func (s *Store) OnCovered(f func(camera string, from, to time.Time) bool) {
	s.mu.Lock()
	s.covered = f
	s.mu.Unlock()
}

// seen brings an event's has_clip up to date before it is handed out.
func (s *Store) seen(e *Event) {
	if s.covered == nil {
		return
	}
	from := time.UnixMilli(int64(e.StartTime * 1000))
	to := s.now()
	if e.EndTime != nil {
		to = time.UnixMilli(int64(*e.EndTime * 1000))
	}
	e.HasClip = e.HasClip || s.covered(e.Camera, from, to)
}

// Changes counts what happened, to tell whether there is anything to save.
func (s *Store) Changes() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.changes
}

// Saved is an event with its thumbnail, as kept between restarts.
type Saved struct {
	Event
	Thumbnail []byte `json:"picture,omitempty"`
}

// Export lists the ended events, oldest first.
func (s *Store) Export() []Saved {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Saved{}
	for _, id := range s.order {
		if e := s.events[id]; e != nil && e.EndTime != nil {
			out = append(out, Saved{Event: *e, Thumbnail: e.Thumbnail})
		}
	}
	return out
}

// Import adds events saved earlier, before those seen since. Their snapshot is
// the thumbnail: whole pictures are not kept.
func (s *Store) Import(list []Saved) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var older []string
	for _, v := range list {
		if v.ID == "" || v.EndTime == nil || s.events[v.ID] != nil {
			continue
		}
		e := v.Event
		e.Thumbnail, e.Snapshot = v.Thumbnail, v.Thumbnail
		e.HasSnapshot = len(v.Thumbnail) > 0
		s.events[e.ID] = &e
		older = append(older, e.ID)
	}
	s.order = append(older, s.order...)
	s.trimLocked()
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
	s.changes++
	s.seen(&m.Before)
	s.seen(&m.After)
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

// SetSubLabel labels an event with a sub-label, as an attribute recognizer
// would. An empty label clears it.
func (s *Store) SetSubLabel(id, label string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.events[id]
	if e == nil {
		return false
	}
	if label == "" {
		e.SubLabel = nil
	} else {
		e.SubLabel = &label
	}
	return true
}

// SetClip says whether the recordings hold the event, and where.
func (s *Store) SetClip(id string, has bool, start, end time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.events[id]; e != nil {
		e.HasClip, e.ClipStart, e.ClipEnd = has, start, end
	}
}

// compareFaces orders the people of an event, strongest match first.
func compareFaces(a, b Face) int {
	return cmp.Or(cmp.Compare(b.Score, a.Score), strings.Compare(a.PersonID, b.PersonID))
}

// MergeFaces adds or updates the people matched in an event's picture,
// keeping the best score per person, strongest match first. The faces slice
// is replaced rather than edited in place, so copies already handed to
// readers stay valid.
func (s *Store) MergeFaces(id string, faces []Face) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.events[id]
	if e == nil {
		return false
	}
	next := append([]Face(nil), e.Faces...)
	for _, f := range faces {
		i := slices.IndexFunc(next, func(x Face) bool { return x.PersonID == f.PersonID })
		if i < 0 {
			next = append(next, f)
			continue
		}
		if f.Score > next[i].Score {
			next[i].Score = f.Score
		}
		next[i].Name, next[i].Known = f.Name, f.Known
	}
	slices.SortStableFunc(next, compareFaces)
	before := *e
	e.Faces = next
	if !slices.Equal(before.Faces, next) {
		s.publishLocked(Message{Type: Update, Before: before, After: *e})
	}
	return true
}

// RenamePerson updates the name and known flag on every event showing a
// person, after the face library was renamed.
func (s *Store) RenamePerson(id, name string, known bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.events {
		if !slices.ContainsFunc(e.Faces, func(x Face) bool { return x.PersonID == id }) {
			continue
		}
		next := append([]Face(nil), e.Faces...)
		for i := range next {
			if next[i].PersonID == id {
				next[i].Name, next[i].Known = name, known
			}
		}
		e.Faces = next
	}
}

// MergePerson shows the person into wherever from was, keeping the better
// score, after two entries of the face library were merged.
func (s *Store) MergePerson(from, into, name string, known bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.events {
		i := slices.IndexFunc(e.Faces, func(x Face) bool { return x.PersonID == from })
		if i < 0 {
			continue
		}
		moved := Face{PersonID: into, Name: name, Known: known, Score: e.Faces[i].Score}
		next := slices.Delete(append([]Face(nil), e.Faces...), i, i+1)
		if j := slices.IndexFunc(next, func(x Face) bool { return x.PersonID == into }); j >= 0 {
			moved.Score = max(moved.Score, next[j].Score)
			next = slices.Delete(next, j, j+1)
		}
		e.Faces = append(next, moved)
		slices.SortStableFunc(e.Faces, compareFaces)
		s.changes++
	}
}

// RemovePerson drops a deleted person from every event's faces.
func (s *Store) RemovePerson(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.events {
		if len(e.Faces) == 0 {
			continue
		}
		next := slices.DeleteFunc(append([]Face(nil), e.Faces...), func(x Face) bool { return x.PersonID == id })
		if len(next) == 0 {
			next = nil
		}
		e.Faces = next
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
	c := *e
	s.seen(&c)
	return c, true
}

// List returns the events that pass the filter, newest first unless the
// filter sorts them another way.
func (s *Store) List(f Filter) []Event {
	list, _ := s.ListPage(f)
	return list
}

// ListPage returns one page of the events that pass the filter and how many
// events match in all, before offset and limit.
func (s *Store) ListPage(f Filter) ([]Event, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	all := make([]Event, 0, len(s.order))
	for i := len(s.order) - 1; i >= 0; i-- {
		if e := s.events[s.order[i]]; e != nil {
			c := *e
			s.seen(&c)
			if f.keep(c) {
				all = append(all, c)
			}
		}
	}
	total := len(all)
	field := f.SortField
	switch field {
	case "time", "score", "camera", "label":
	default:
		field = "time"
	}
	order := f.SortOrder
	if order != "asc" && order != "desc" {
		if field == "camera" || field == "label" {
			order = "asc"
		} else {
			order = "desc"
		}
	}
	slices.SortStableFunc(all, func(a, b Event) int { return compareEvents(a, b, field, order) })
	if f.Offset > 0 {
		if f.Offset >= len(all) {
			return []Event{}, total
		}
		all = all[f.Offset:]
	}
	if f.Limit > 0 && len(all) > f.Limit {
		all = all[:f.Limit]
	}
	return all, total
}

// Delete removes an event, keeping its recordings.
func (s *Store) Delete(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.events[id]; !ok {
		return false
	}
	delete(s.events, id)
	s.changes++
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
