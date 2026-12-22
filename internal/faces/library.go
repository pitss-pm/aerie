package faces

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultPeopleMinSimilarity is how alike two faces must be to count as
	// the same person when the sensitivity setting is unset.
	DefaultPeopleMinSimilarity = 0.70
	// DefaultPeopleWindowSeconds is how long a face counts toward the people
	// counter when the sensitivity setting is unset.
	DefaultPeopleWindowSeconds = 30
	// maxWindow bounds the people window; observations older than this are
	// dropped.
	maxWindow = 3600 * time.Second
)

// FaceInput is one detected face handed to the library: its embedding and
// the JPEG crop kept as its thumbnail.
type FaceInput struct {
	Embedding Descriptor
	Thumbnail []byte
}

// Match tells which person a face belongs to and how alike they were. A new
// unknown cluster matches itself with score 1.
type Match struct {
	PersonID string  `json:"person_id"`
	Name     string  `json:"name"`
	Known    bool    `json:"known"`
	Score    float64 `json:"score"`
}

// PersonSummary is what the face library API shows for a person or unknown
// cluster.
type PersonSummary struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Known        bool     `json:"known"`
	FaceCount    int      `json:"face_count"`
	EventCount   int      `json:"event_count"`
	FirstSeen    float64  `json:"first_seen"`
	LastSeen     float64  `json:"last_seen"`
	Cameras      []string `json:"cameras"`
	ThumbnailURL string   `json:"thumbnail_url"`
}

// LiveEntry is one camera where a person was seen within the people window.
type LiveEntry struct {
	Camera       string  `json:"camera"`
	LastSeen     float64 `json:"last_seen"`
	EventID      string  `json:"event_id"`
	ThumbnailURL string  `json:"thumbnail_url"`
}

// PeoplePerson is one person counted on a camera or in a group.
type PeoplePerson struct {
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	Known        bool    `json:"known"`
	LastSeen     float64 `json:"last_seen"`
	ThumbnailURL string  `json:"thumbnail_url"`
}

// PeopleCamera is one camera's people count.
type PeopleCamera struct {
	Count  int            `json:"count"`
	People []PeoplePerson `json:"people"`
}

// PeopleGroup is the combined count of a camera group.
type PeopleGroup struct {
	Cameras []string       `json:"cameras"`
	Count   int            `json:"count"`
	People  []PeoplePerson `json:"people"`
}

// PeopleReport is the answer of GET /api/aerie/people.
type PeopleReport struct {
	Enabled   bool                    `json:"enabled"`
	UpdatedAt float64                 `json:"updated_at"`
	Cameras   map[string]PeopleCamera `json:"cameras"`
	Groups    map[string]PeopleGroup  `json:"groups"`
}

// PeopleConfig carries the settings the people counter is evaluated with.
type PeopleConfig struct {
	Enabled       bool
	Now           time.Time
	Window        time.Duration
	MinSimilarity float64
	Cameras       []string
	Groups        map[string][]string
}

// Observation is one person seen on a camera, linked to the event whose
// frame they were seen in.
type Observation struct {
	PersonID string  `json:"person_id"`
	Camera   string  `json:"camera"`
	EventID  string  `json:"event_id"`
	At       float64 `json:"at"`
	Score    float64 `json:"score"`
}

// person is a known person or an unknown cluster. Its embedding and
// thumbnail are the anchor the cluster was created with (or enrolled with);
// keeping them fixed stops a cluster from drifting as new faces arrive.
type person struct {
	ID        string             `json:"id"`
	Name      string             `json:"name,omitempty"`
	Known     bool               `json:"known"`
	Embedding Descriptor         `json:"embedding,omitempty"`
	Aliases   []Descriptor       `json:"aliases,omitempty"` // anchors of merged clusters
	Samples   []sample           `json:"samples,omitempty"` // later looks, for merging
	Thumbnail []byte             `json:"thumbnail,omitempty"`
	FaceCount int                `json:"face_count"`
	FirstSeen float64            `json:"first_seen"`
	LastSeen  float64            `json:"last_seen"`
	Cameras   []string           `json:"cameras,omitempty"`
	Events    map[string]float64 `json:"events,omitempty"`
}

type libraryFile struct {
	Version      int           `json:"version"`
	People       []*person     `json:"people"`
	Observations []Observation `json:"observations,omitempty"`
}

// Library keeps known people, unknown face clusters and recent observations.
// It is safe for concurrent use. When path is set, every change is written
// there as JSON (best effort) and loaded when the library is opened.
type Library struct {
	mu     sync.Mutex
	path   string
	people map[string]*person
	obs    map[string]Observation // camera \x00 event \x00 person -> latest
}

// NewLibrary opens a library, loading path when it exists. An unreadable or
// broken file is treated as an empty library: faces are best effort and must
// never stop the node from starting.
func NewLibrary(path string) *Library {
	l := &Library{path: path, people: map[string]*person{}, obs: map[string]Observation{}}
	if path != "" {
		l.load()
	}
	return l
}

func (l *Library) load() {
	b, err := os.ReadFile(l.path)
	if err != nil {
		return
	}
	var f libraryFile
	if json.Unmarshal(b, &f) != nil {
		return
	}
	for _, p := range f.People {
		if p == nil || p.ID == "" {
			continue
		}
		if p.Events == nil {
			p.Events = map[string]float64{}
		}
		l.people[p.ID] = p
	}
	for _, o := range f.Observations {
		if o.PersonID == "" || o.Camera == "" || o.EventID == "" || l.people[o.PersonID] == nil {
			continue
		}
		l.obs[obsKey(o.Camera, o.EventID, o.PersonID)] = o
	}
}

// saveLocked writes the library to disk in one step. Errors are ignored: the
// library keeps working in memory when the file cannot be written.
func (l *Library) saveLocked() {
	if l.path == "" {
		return
	}
	f := libraryFile{Version: 1}
	ids := l.sortedIDsLocked()
	f.People = make([]*person, 0, len(ids))
	for _, id := range ids {
		f.People = append(f.People, l.people[id])
	}
	if len(l.obs) > 0 {
		f.Observations = make([]Observation, 0, len(l.obs))
		for _, o := range l.obs {
			f.Observations = append(f.Observations, o)
		}
		sort.Slice(f.Observations, func(i, j int) bool {
			a, b := f.Observations[i], f.Observations[j]
			if a.At != b.At {
				return a.At < b.At
			}
			if a.Camera != b.Camera {
				return a.Camera < b.Camera
			}
			if a.EventID != b.EventID {
				return a.EventID < b.EventID
			}
			return a.PersonID < b.PersonID
		})
	}
	b, err := json.Marshal(f)
	if err != nil {
		return
	}
	dir := filepath.Dir(l.path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	tmp, err := os.CreateTemp(dir, ".faces-*")
	if err != nil {
		return
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return
	}
	if err := tmp.Close(); err != nil {
		return
	}
	_ = os.Rename(name, l.path)
}

func (l *Library) sortedIDsLocked() []string {
	ids := make([]string, 0, len(l.people))
	for id := range l.people {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

func obsKey(camera, eventID, personID string) string {
	return camera + "\x00" + eventID + "\x00" + personID
}

func personThumbnailURL(id string) string {
	return "/api/aerie/faces/" + id + "/thumbnail.jpg"
}

func (l *Library) newIDLocked() string {
	for {
		var b [6]byte
		if _, err := rand.Read(b[:]); err != nil {
			// crypto/rand does not fail on supported systems; fall back to
			// the clock rather than spin forever if it ever does.
			id := "p_" + strconv.FormatInt(time.Now().UnixNano(), 16)
			if _, taken := l.people[id]; !taken {
				return id
			}
			continue
		}
		id := "p_" + hex.EncodeToString(b[:])
		if _, taken := l.people[id]; !taken {
			return id
		}
	}
}

func (l *Library) summaryLocked(p *person) PersonSummary {
	cams := append([]string{}, p.Cameras...)
	sort.Strings(cams)
	s := PersonSummary{
		ID: p.ID, Name: p.Name, Known: p.Known, FaceCount: p.FaceCount, EventCount: len(p.Events),
		FirstSeen: p.FirstSeen, LastSeen: p.LastSeen, Cameras: cams,
	}
	if len(p.Thumbnail) > 0 {
		s.ThumbnailURL = personThumbnailURL(p.ID)
	}
	return s
}

// Recognize matches each face of one frame against the library and updates
// it. A face whose best similarity is at least minSim joins that person or
// cluster; otherwise it starts a new unknown cluster. Every match is linked
// to eventID and refreshes the observation for camera at at. minSim 0 uses
// DefaultPeopleMinSimilarity.
func (l *Library) Recognize(camera, eventID string, at time.Time, inputs []FaceInput, minSim float64) []Match {
	if minSim <= 0 {
		minSim = DefaultPeopleMinSimilarity
	}
	atSec := float64(at.UnixMilli()) / 1000
	l.mu.Lock()
	defer l.mu.Unlock()
	changed := false
	for k, o := range l.obs {
		if o.At < atSec-maxWindow.Seconds() {
			delete(l.obs, k)
			changed = true
		}
	}
	ids := l.sortedIDsLocked()
	matches := []Match{}
	seen := map[string]int{} // person id -> index in matches
	for _, in := range inputs {
		if len(in.Embedding) == 0 {
			continue
		}
		bestID, bestSim := "", -1.0
		for _, id := range ids {
			p := l.people[id]
			if len(p.Embedding) == 0 {
				continue
			}
			if sim := p.likeness(in.Embedding); sim > bestSim {
				bestID, bestSim = id, sim
			}
		}
		score := 1.0
		var p *person
		if bestID != "" && bestSim >= minSim {
			p = l.people[bestID]
			score = bestSim
			p.keepSample(in.Embedding)
		} else {
			bestID = l.newIDLocked()
			p = &person{
				ID: bestID, Embedding: append(Descriptor(nil), in.Embedding...), Thumbnail: append([]byte(nil), in.Thumbnail...),
				FirstSeen: atSec, LastSeen: atSec, Cameras: []string{camera}, Events: map[string]float64{},
			}
			l.people[bestID] = p
			ids = l.sortedIDsLocked()
		}
		if p.Events == nil {
			p.Events = map[string]float64{}
		}
		if old, ok := p.Events[eventID]; !ok || score > old {
			p.Events[eventID] = score
		}
		// The same person may be matched by two faces in one frame; count
		// and observe them once, keeping the better score.
		if i, dup := seen[bestID]; dup {
			if score > matches[i].Score {
				matches[i].Score = score
			}
			continue
		}
		seen[bestID] = len(matches)
		p.FaceCount++
		if p.FirstSeen == 0 || atSec < p.FirstSeen {
			p.FirstSeen = atSec
		}
		if atSec > p.LastSeen {
			p.LastSeen = atSec
		}
		if !slices.Contains(p.Cameras, camera) {
			p.Cameras = append(p.Cameras, camera)
		}
		if len(p.Thumbnail) == 0 && len(in.Thumbnail) > 0 {
			p.Thumbnail = append([]byte(nil), in.Thumbnail...)
		}
		key := obsKey(camera, eventID, bestID)
		if old, ok := l.obs[key]; !ok || atSec >= old.At {
			l.obs[key] = Observation{PersonID: bestID, Camera: camera, EventID: eventID, At: atSec, Score: score}
		}
		matches = append(matches, Match{PersonID: bestID, Name: p.Name, Known: p.Known, Score: score})
		changed = true
	}
	if len(matches) > 1 {
		sort.SliceStable(matches, func(i, j int) bool {
			if matches[i].Score != matches[j].Score {
				return matches[i].Score > matches[j].Score
			}
			return matches[i].PersonID < matches[j].PersonID
		})
	}
	if changed {
		l.saveLocked()
	}
	return matches
}

// Enroll adds a known person from an image's embedding and thumbnail, with
// no camera observations yet.
func (l *Library) Enroll(name string, emb Descriptor, thumb []byte, at time.Time) PersonSummary {
	name = strings.TrimSpace(name)
	atSec := float64(at.UnixMilli()) / 1000
	l.mu.Lock()
	defer l.mu.Unlock()
	id := l.newIDLocked()
	p := &person{
		ID: id, Name: name, Known: true, Embedding: append(Descriptor(nil), emb...), Thumbnail: append([]byte(nil), thumb...),
		FaceCount: 1, FirstSeen: atSec, LastSeen: atSec, Events: map[string]float64{},
	}
	l.people[id] = p
	l.saveLocked()
	return l.summaryLocked(p)
}

// Rename names an unknown cluster (or renames a known person) and marks it
// known. A blank name is rejected.
func (l *Library) Rename(id, name string) (PersonSummary, bool) {
	name = strings.TrimSpace(name)
	if name == "" {
		return PersonSummary{}, false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	p := l.people[id]
	if p == nil {
		return PersonSummary{}, false
	}
	p.Name, p.Known = name, true
	l.saveLocked()
	return l.summaryLocked(p), true
}

// Delete removes a person or cluster and its observations.
func (l *Library) Delete(id string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.people[id] == nil {
		return false
	}
	delete(l.people, id)
	for k, o := range l.obs {
		if o.PersonID == id {
			delete(l.obs, k)
		}
	}
	l.saveLocked()
	return true
}

// List returns every known person and unknown cluster: known people first,
// then most recently seen first.
func (l *Library) List() []PersonSummary {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]PersonSummary, 0, len(l.people))
	for _, p := range l.people {
		out = append(out, l.summaryLocked(p))
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Known != out[j].Known {
			return out[i].Known
		}
		if out[i].LastSeen != out[j].LastSeen {
			return out[i].LastSeen > out[j].LastSeen
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// Summary returns one person or cluster.
func (l *Library) Summary(id string) (PersonSummary, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	p := l.people[id]
	if p == nil {
		return PersonSummary{}, false
	}
	return l.summaryLocked(p), true
}

// Thumbnail returns the JPEG crop kept for a person.
func (l *Library) Thumbnail(id string) ([]byte, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	p := l.people[id]
	if p == nil || len(p.Thumbnail) == 0 {
		return nil, false
	}
	return append([]byte(nil), p.Thumbnail...), true
}

// EventIDs returns the events a person was matched in, sorted.
func (l *Library) EventIDs(id string) []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	p := l.people[id]
	if p == nil {
		return []string{}
	}
	out := make([]string, 0, len(p.Events))
	for eventID := range p.Events {
		out = append(out, eventID)
	}
	sort.Strings(out)
	return out
}

// Live returns the cameras where a person was observed within window, latest
// observation per camera, newest first.
func (l *Library) Live(id string, now time.Time, window time.Duration) []LiveEntry {
	if window <= 0 {
		window = DefaultPeopleWindowSeconds * time.Second
	}
	if window > maxWindow {
		window = maxWindow
	}
	cutoff := float64(now.Add(-window).UnixMilli()) / 1000
	l.mu.Lock()
	defer l.mu.Unlock()
	p := l.people[id]
	if p == nil {
		return []LiveEntry{}
	}
	latest := map[string]Observation{}
	for _, o := range l.obs {
		if o.PersonID != id || o.At < cutoff {
			continue
		}
		cur, ok := latest[o.Camera]
		if !ok || o.At > cur.At || (o.At == cur.At && o.EventID > cur.EventID) {
			latest[o.Camera] = o
		}
	}
	thumb := ""
	if len(p.Thumbnail) > 0 {
		thumb = personThumbnailURL(id)
	}
	out := make([]LiveEntry, 0, len(latest))
	for _, o := range latest {
		out = append(out, LiveEntry{Camera: o.Camera, LastSeen: o.At, EventID: o.EventID, ThumbnailURL: thumb})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].LastSeen != out[j].LastSeen {
			return out[i].LastSeen > out[j].LastSeen
		}
		return out[i].Camera < out[j].Camera
	})
	return out
}

// People reports who is on each camera and in each camera group within the
// configured window. When the counter is off, the report says so and carries
// no cameras or groups.
func (l *Library) People(cfg PeopleConfig) PeopleReport {
	now := cfg.Now
	if now.IsZero() {
		now = time.Now()
	}
	rep := PeopleReport{
		Enabled: cfg.Enabled, UpdatedAt: float64(now.UnixMilli()) / 1000,
		Cameras: map[string]PeopleCamera{}, Groups: map[string]PeopleGroup{},
	}
	if !cfg.Enabled {
		return rep
	}
	window := cfg.Window
	if window <= 0 {
		window = DefaultPeopleWindowSeconds * time.Second
	}
	if window > maxWindow {
		window = maxWindow
	}
	minSim := cfg.MinSimilarity
	if minSim <= 0 {
		minSim = DefaultPeopleMinSimilarity
	}
	cutoff := float64(now.Add(-window).UnixMilli()) / 1000
	l.mu.Lock()
	defer l.mu.Unlock()

	// Per camera and person: the latest observation inside the window.
	perCam := map[string]map[string]float64{}
	for _, o := range l.obs {
		if o.At < cutoff || l.people[o.PersonID] == nil {
			continue
		}
		m := perCam[o.Camera]
		if m == nil {
			m = map[string]float64{}
			perCam[o.Camera] = m
		}
		if o.At > m[o.PersonID] {
			m[o.PersonID] = o.At
		}
	}
	peopleOf := func(seen map[string]float64) PeopleCamera {
		people := make([]PeoplePerson, 0, len(seen))
		for id, at := range seen {
			p := l.people[id]
			if p == nil {
				continue
			}
			pp := PeoplePerson{ID: id, Name: p.Name, Known: p.Known, LastSeen: at}
			if len(p.Thumbnail) > 0 {
				pp.ThumbnailURL = personThumbnailURL(id)
			}
			people = append(people, pp)
		}
		sort.Slice(people, func(i, j int) bool {
			if people[i].LastSeen != people[j].LastSeen {
				return people[i].LastSeen > people[j].LastSeen
			}
			if people[i].Known != people[j].Known {
				return people[i].Known
			}
			return people[i].ID < people[j].ID
		})
		return PeopleCamera{Count: len(people), People: people}
	}
	cams := append([]string(nil), cfg.Cameras...)
	sort.Strings(cams)
	for _, cam := range cams {
		rep.Cameras[cam] = peopleOf(perCam[cam])
	}
	for name, groupCams := range cfg.Groups {
		union := map[string]float64{}
		for _, cam := range groupCams {
			for id, at := range perCam[cam] {
				if at > union[id] {
					union[id] = at
				}
			}
		}
		g := peopleOf(dedupeUnknown(l, union, minSim))
		rep.Groups[name] = PeopleGroup{Cameras: append([]string{}, groupCams...), Count: g.Count, People: g.People}
	}
	return rep
}

// dedupeUnknown collapses unknown clusters whose embeddings are at least
// minSim alike, so the same stranger seen on two cameras of a group counts
// once. Known people are distinct people and stay as they are.
func dedupeUnknown(l *Library, seen map[string]float64, minSim float64) map[string]float64 {
	out := map[string]float64{}
	var unknowns []string
	for id, at := range seen {
		p := l.people[id]
		if p == nil {
			continue
		}
		if p.Known {
			out[id] = at
			continue
		}
		unknowns = append(unknowns, id)
	}
	sort.Slice(unknowns, func(i, j int) bool {
		a, b := unknowns[i], unknowns[j]
		if seen[a] != seen[b] {
			return seen[a] > seen[b]
		}
		return a < b
	})
	var reps []string
	for _, id := range unknowns {
		p := l.people[id]
		dup := false
		for _, r := range reps {
			if Similarity(p.Embedding, l.people[r].Embedding) >= minSim {
				dup = true
				break
			}
		}
		if !dup {
			reps = append(reps, id)
			out[id] = seen[id]
		}
	}
	return out
}
