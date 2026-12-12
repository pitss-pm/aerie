package faces

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func sampleInput(t *testing.T) FaceInput {
	t.Helper()
	gray, w, h, box := sampleFace(t)
	emb := EmbedGray(gray, w, h, box)
	if len(emb) == 0 {
		t.Fatal("no embedding")
	}
	return FaceInput{Embedding: emb, Thumbnail: ThumbnailGray(gray, w, h, box, 0)}
}

// shiftedInput is the sample face moved three pixels, still above the
// default similarity threshold but below a strict one.
func shiftedInput(t *testing.T) FaceInput {
	t.Helper()
	gray, w, h, box := sampleFace(t)
	shifted := make([]byte, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			shifted[y*w+x] = gray[max(y-3, 0)*w+max(x-3, 0)]
		}
	}
	return FaceInput{Embedding: EmbedGray(shifted, w, h, box), Thumbnail: ThumbnailGray(shifted, w, h, box, 0)}
}

func TestRecognizeMatchesAndClusters(t *testing.T) {
	lib := NewLibrary("")
	face := sampleInput(t)
	at := time.Unix(1000, 0).UTC()

	m := lib.Recognize("yard", "e1", at, []FaceInput{face}, 0.70)
	if len(m) != 1 {
		t.Fatalf("matches: %+v", m)
	}
	first := m[0]
	if !strings.HasPrefix(first.PersonID, "p_") || len(first.PersonID) != 14 {
		t.Fatalf("person id %q should be p_ plus 12 hex digits", first.PersonID)
	}
	if first.Known || first.Name != "" || first.Score != 1 {
		t.Fatalf("new unknown cluster: %+v", first)
	}

	// The same face in another frame and on another camera joins the cluster.
	at2 := at.Add(5 * time.Second)
	m = lib.Recognize("door", "e2", at2, []FaceInput{face}, 0.70)
	if len(m) != 1 || m[0].PersonID != first.PersonID || m[0].Score < 0.99 {
		t.Fatalf("same face did not match: %+v", m)
	}
	list := lib.List()
	if len(list) != 1 {
		t.Fatalf("people: %+v", list)
	}
	p := list[0]
	if p.FaceCount != 2 || p.EventCount != 2 || p.FirstSeen != 1000 || p.LastSeen != 1005 {
		t.Fatalf("summary counters: %+v", p)
	}
	if strings.Join(p.Cameras, ",") != "door,yard" {
		t.Fatalf("cameras: %+v", p.Cameras)
	}
	if p.ThumbnailURL != "/api/aerie/faces/"+p.ID+"/thumbnail.jpg" {
		t.Fatalf("thumbnail url: %q", p.ThumbnailURL)
	}
	if thumb, ok := lib.Thumbnail(p.ID); !ok || len(thumb) == 0 {
		t.Fatal("no thumbnail for person")
	}
	if ids := lib.EventIDs(p.ID); strings.Join(ids, ",") != "e1,e2" {
		t.Fatalf("event ids: %v", ids)
	}

	// A strict threshold splits a shifted face into a second unknown cluster.
	shift := shiftedInput(t)
	sim := Similarity(face.Embedding, shift.Embedding)
	if sim < 0.85 || sim >= 0.99 {
		t.Fatalf("shifted similarity %.3f is outside the test's range", sim)
	}
	m = lib.Recognize("yard", "e3", at2.Add(time.Second), []FaceInput{shift}, 0.99)
	if len(m) != 1 || m[0].PersonID == first.PersonID {
		t.Fatalf("strict threshold should create a new cluster: %+v", m)
	}
	second := m[0].PersonID
	if len(lib.List()) != 2 {
		t.Fatalf("clusters: %+v", lib.List())
	}

	// With the default threshold the shifted face joins its own anchor
	// cluster (similarity 1) and creates no third cluster.
	m = lib.Recognize("yard", "e4", at2.Add(2*time.Second), []FaceInput{shift}, 0.70)
	if len(m) != 1 || m[0].PersonID != second || m[0].Score < 0.99 {
		t.Fatalf("shifted face did not join its cluster: %+v", m)
	}
	if len(lib.List()) != 2 {
		t.Fatalf("extra cluster after matched face: %+v", lib.List())
	}

	// An unrelated face with a different embedding length has similarity 0
	// to every real embedding and starts a third unknown cluster.
	x := make(Descriptor, 3*EmbedSize*EmbedSize+2)
	for i := range x {
		x[i] = 1
	}
	other := FaceInput{Embedding: x, Thumbnail: []byte("jpeg")}
	m = lib.Recognize("yard", "e5", at2.Add(3*time.Second), []FaceInput{other}, 0.70)
	if len(m) != 1 || m[0].PersonID == first.PersonID {
		t.Fatalf("unrelated face matched: %+v", m)
	}
	if len(lib.List()) != 3 {
		t.Fatalf("clusters: %+v", lib.List())
	}

	// A face with no embedding is skipped.
	if got := lib.Recognize("yard", "e6", at2, []FaceInput{{}}, 0.70); len(got) != 0 {
		t.Fatalf("empty embedding matched: %+v", got)
	}

	// Known first, then most recently seen. (Enrolling with an unrelated
	// embedding keeps this cluster's identical anchor out of the matching
	// checks above; enrolled matching is covered by TestLibraryPersistence.)
	known := lib.Enroll("Alice", other.Embedding, other.Thumbnail, at)
	list = lib.List()
	if len(list) != 4 || list[0].ID != known.ID || !list[0].Known || list[0].Name != "Alice" {
		t.Fatalf("list order: %+v", list)
	}
	if list[1].Known {
		t.Fatalf("unknowns must follow known people: %+v", list)
	}
	if list[1].LastSeen < list[2].LastSeen {
		t.Fatalf("unknowns not newest first: %+v", list)
	}
}

func TestRecognizeSyntheticThresholds(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(2000, 0).UTC()
	v := func(vals ...float32) FaceInput { return FaceInput{Embedding: Descriptor(vals), Thumbnail: []byte{1}} }

	a := lib.Recognize("cam", "e1", at, []FaceInput{v(1, 0, 0)}, 0.70)
	if len(a) != 1 {
		t.Fatal(a)
	}
	// Cosine 0.8: at threshold 0.7 it joins, at 0.9 it does not.
	if m := lib.Recognize("cam", "e2", at.Add(time.Second), []FaceInput{v(0.8, 0.6, 0)}, 0.70); len(m) != 1 || m[0].PersonID != a[0].PersonID {
		t.Fatalf("0.8 did not match at 0.70: %+v", m)
	}
	if len(lib.List()) != 1 {
		t.Fatalf("unexpected extra cluster: %+v", lib.List())
	}
	m := lib.Recognize("cam", "e3", at.Add(2*time.Second), []FaceInput{v(0.8, 0.6, 0)}, 0.90)
	if len(m) != 1 || m[0].PersonID == a[0].PersonID {
		t.Fatalf("0.8 matched at 0.90: %+v", m)
	}
	if m[0].Score != 1 || m[0].Known || m[0].Name != "" {
		t.Fatalf("new cluster match: %+v", m)
	}
	// Zero similarity stays below any positive threshold.
	m = lib.Recognize("cam", "e4", at.Add(3*time.Second), []FaceInput{v(0, 1, 0)}, 0.01)
	if len(m) != 1 || m[0].PersonID == a[0].PersonID {
		t.Fatalf("orthogonal vector matched: %+v", m)
	}
	// Two faces of the same person in one frame count once.
	before := len(lib.List())
	one, ok := lib.Summary(a[0].PersonID)
	if !ok {
		t.Fatal("first cluster disappeared")
	}
	count := one.FaceCount
	m = lib.Recognize("cam", "e5", at.Add(4*time.Second), []FaceInput{v(1, 0, 0), v(1, 0, 0)}, 0.70)
	if len(m) != 1 || m[0].PersonID != one.ID {
		t.Fatalf("duplicate face in one frame: %+v", m)
	}
	if len(lib.List()) != before {
		t.Fatalf("duplicate face created a cluster: %+v", lib.List())
	}
	got, _ := lib.Summary(one.ID)
	if got.FaceCount != count+1 || got.EventCount != one.EventCount+1 {
		t.Fatalf("duplicate face counted twice: before %+v after %+v", one, got)
	}
}

func TestEnrollRenameDelete(t *testing.T) {
	lib := NewLibrary("")
	face := sampleInput(t)
	at := time.Unix(3000, 0).UTC()
	p := lib.Enroll("  Alice  ", face.Embedding, face.Thumbnail, at)
	if !p.Known || p.Name != "Alice" || p.FaceCount != 1 || p.EventCount != 0 || p.FirstSeen != 3000 || p.LastSeen != 3000 {
		t.Fatalf("enrolled: %+v", p)
	}
	if p.Cameras == nil || len(p.Cameras) != 0 {
		t.Fatalf("enrolled cameras should be an empty list: %+v", p.Cameras)
	}
	if p.ThumbnailURL == "" {
		t.Fatal("enrolled person has no thumbnail url")
	}

	// Enrolling more people with the same name makes separate people.
	p2 := lib.Enroll("Alice", face.Embedding, face.Thumbnail, at)
	if p2.ID == p.ID {
		t.Fatalf("duplicate id %q", p2.ID)
	}

	// An unknown cluster starts without a name and is renamed by PUT/rename.
	other := FaceInput{Embedding: Descriptor{0, 0, 1}}
	m := lib.Recognize("yard", "e1", at, []FaceInput{other}, 0.70)
	if len(m) != 1 || m[0].Known || m[0].Name != "" {
		t.Fatalf("unknown: %+v", m)
	}
	id := m[0].PersonID
	if _, ok := lib.Rename(id, "   "); ok {
		t.Fatal("blank rename accepted")
	}
	if _, ok := lib.Rename("p_missing", "Bob"); ok {
		t.Fatal("rename of missing person succeeded")
	}
	renamed, ok := lib.Rename(id, "  Bob  ")
	if !ok || !renamed.Known || renamed.Name != "Bob" || renamed.ID != id {
		t.Fatalf("renamed: %+v ok=%v", renamed, ok)
	}
	m = lib.Recognize("yard", "e2", at.Add(time.Second), []FaceInput{other}, 0.70)
	if len(m) != 1 || !m[0].Known || m[0].Name != "Bob" || m[0].PersonID != id {
		t.Fatalf("match after rename: %+v", m)
	}
	if sum, _ := lib.Summary(id); sum.FaceCount != 2 || sum.EventCount != 2 {
		t.Fatalf("renamed summary: %+v", sum)
	}

	// Delete removes the person and its observations.
	if !lib.Delete(id) {
		t.Fatal("delete failed")
	}
	if lib.Delete(id) {
		t.Fatal("second delete succeeded")
	}
	if _, ok := lib.Summary(id); ok {
		t.Fatal("deleted person still summarized")
	}
	if _, ok := lib.Thumbnail(id); ok {
		t.Fatal("deleted person still has a thumbnail")
	}
	if live := lib.Live(id, at.Add(time.Second), 30*time.Second); len(live) != 0 {
		t.Fatalf("deleted person still live: %+v", live)
	}
	if ids := lib.EventIDs(id); len(ids) != 0 {
		t.Fatalf("deleted person still has events: %v", ids)
	}
	rep := lib.People(PeopleConfig{Enabled: true, Now: at.Add(time.Second), Window: 30 * time.Second, Cameras: []string{"yard"}})
	if rep.Cameras["yard"].Count != 0 {
		t.Fatalf("deleted person still counted: %+v", rep)
	}
}

func TestLibraryPersistence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "faces.json")
	lib := NewLibrary(path)
	face := sampleInput(t)
	at := time.Unix(4000, 0).UTC()
	known := lib.Enroll("Alice", face.Embedding, face.Thumbnail, at)
	m := lib.Recognize("yard", "e1", at, []FaceInput{face}, 0.70)
	if len(m) != 1 || m[0].PersonID != known.ID {
		t.Fatalf("enrolled match: %+v", m)
	}
	unknown := FaceInput{Embedding: Descriptor{1, 2, 3}, Thumbnail: []byte("thumb-bytes")}
	um := lib.Recognize("door", "e2", at.Add(2*time.Second), []FaceInput{unknown}, 0.70)
	if len(um) != 1 {
		t.Fatalf("unknown: %+v", um)
	}
	uid := um[0].PersonID
	if _, ok := lib.Rename(uid, "Bob"); !ok {
		t.Fatal("rename failed")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// The file carries base64 thumbnails and embeddings as JSON.
	var doc struct {
		People []struct {
			ID        string             `json:"id"`
			Name      string             `json:"name"`
			Known     bool               `json:"known"`
			Embedding []float32          `json:"embedding"`
			Thumbnail []byte             `json:"thumbnail"`
			Events    map[string]float64 `json:"events"`
		} `json:"people"`
		Observations []Observation `json:"observations"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("faces.json is not valid JSON: %v", err)
	}
	if len(doc.People) != 2 || len(doc.Observations) != 2 {
		t.Fatalf("faces.json content: %d people, %d observations", len(doc.People), len(doc.Observations))
	}
	if !bytes.Contains(raw, []byte(`"thumbnail":"`)) {
		t.Fatal("thumbnail is not stored as base64")
	}

	// A new library over the same file sees the same people, anchors and
	// observations.
	re := NewLibrary(path)
	list := re.List()
	if len(list) != 2 {
		t.Fatalf("reloaded people: %+v", list)
	}
	byID := map[string]PersonSummary{}
	for _, p := range list {
		byID[p.ID] = p
	}
	if a := byID[known.ID]; !a.Known || a.Name != "Alice" || a.FaceCount != 2 || a.EventCount != 1 || a.LastSeen != 4000 {
		t.Fatalf("known after reload: %+v", a)
	}
	if b := byID[uid]; !b.Known || b.Name != "Bob" || b.FaceCount != 1 || b.EventCount != 1 || b.LastSeen != 4002 {
		t.Fatalf("renamed unknown after reload: %+v", b)
	}
	thumb, ok := re.Thumbnail(known.ID)
	if !ok || !bytes.Equal(thumb, face.Thumbnail) {
		t.Fatal("thumbnail changed across reload")
	}
	if _, ok := re.Thumbnail(uid); !ok {
		t.Fatal("synthetic thumbnail missing after reload")
	}
	// Embeddings still match after reload.
	mt := re.Recognize("yard", "e3", at.Add(5*time.Second), []FaceInput{face}, 0.70)
	if len(mt) != 1 || mt[0].PersonID != known.ID || mt[0].Score < 0.99 {
		t.Fatalf("reloaded anchor does not match: %+v", mt)
	}
	// Observations were reloaded too.
	rep := re.People(PeopleConfig{Enabled: true, Now: at.Add(3 * time.Second), Window: 30 * time.Second, Cameras: []string{"door", "yard"}})
	if rep.Cameras["door"].Count != 1 || rep.Cameras["yard"].Count != 1 {
		t.Fatalf("counts after reload: %+v", rep)
	}

	// A broken file is ignored instead of failing to open.
	bad := filepath.Join(t.TempDir(), "faces.json")
	if err := os.WriteFile(bad, []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if l := NewLibrary(bad); len(l.List()) != 0 {
		t.Fatalf("broken file loaded people: %+v", l.List())
	}
	// No path keeps everything in memory.
	mem := NewLibrary("")
	mem.Enroll("Mem", face.Embedding, face.Thumbnail, at)
	if len(mem.List()) != 1 {
		t.Fatal("memory-only library lost a person")
	}
}

func TestPeopleCounterDisabledAndWindows(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(5000, 0).UTC()
	face := sampleInput(t)
	// Observations exist even while the counter is switched off.
	lib.Recognize("yard", "e1", at, []FaceInput{face}, 0.70)

	off := lib.People(PeopleConfig{Enabled: false, Now: at.Add(time.Second), Cameras: []string{"yard"}, Groups: map[string][]string{"outside": {"yard"}}})
	if off.Enabled || len(off.Cameras) != 0 || len(off.Groups) != 0 || off.UpdatedAt != 5001 {
		t.Fatalf("disabled report: %+v", off)
	}
	if off.Cameras == nil || off.Groups == nil {
		t.Fatalf("disabled maps must be empty objects, not nil: %+v", off)
	}
	stored, _ := json.Marshal(off)
	if !strings.Contains(string(stored), `"cameras":{}`) || !strings.Contains(string(stored), `"groups":{}`) {
		t.Fatalf("disabled report JSON: %s", stored)
	}

	// Enabled: per camera and group counts inside the window.
	lib.Recognize("door", "e2", at.Add(time.Second), []FaceInput{face}, 0.70)
	cfg := PeopleConfig{
		Enabled: true, Window: 30 * time.Second, MinSimilarity: 0.70,
		Cameras: []string{"yard", "door", "empty"},
		Groups:  map[string][]string{"outside": {"yard", "door"}, "none": {}},
	}
	rep := lib.People(PeopleConfig{Enabled: true, Now: at.Add(5 * time.Second), Window: 30 * time.Second, MinSimilarity: 0.70,
		Cameras: cfg.Cameras, Groups: cfg.Groups})
	if !rep.Enabled || rep.UpdatedAt != 5005 {
		t.Fatalf("enabled report: %+v", rep)
	}
	if c := rep.Cameras["yard"]; c.Count != 1 || len(c.People) != 1 || c.People[0].LastSeen != 5000 || c.People[0].ThumbnailURL == "" {
		t.Fatalf("yard: %+v", c)
	}
	if c := rep.Cameras["door"]; c.Count != 1 || c.People[0].LastSeen != 5001 {
		t.Fatalf("door: %+v", c)
	}
	if c, ok := rep.Cameras["empty"]; !ok || c.Count != 0 || c.People == nil || len(c.People) != 0 {
		t.Fatalf("empty camera: %+v ok=%v", c, ok)
	}
	if g := rep.Groups["outside"]; g.Count != 1 || len(g.People) != 1 || strings.Join(g.Cameras, ",") != "yard,door" {
		t.Fatalf("outside group should count the same person once: %+v", g)
	}
	if g, ok := rep.Groups["none"]; !ok || g.Count != 0 || g.Cameras == nil || g.People == nil {
		t.Fatalf("empty group must be present as a list: %+v ok=%v", g, ok)
	}
	// JSON uses [] not null for empty people.
	raw, _ := json.Marshal(rep.Groups["none"])
	if !strings.Contains(string(raw), `"people":[]`) {
		t.Fatalf("empty group JSON: %s", raw)
	}

	// After the window both are gone; at the boundary the yard observation
	// is still inside while the door one is not (cutoff = now - window).
	// now = at+31 => cutoff = at+1: yard at at is out, door at at+1 stays.
	rep = lib.People(PeopleConfig{Enabled: true, Now: at.Add(31 * time.Second), Window: 30 * time.Second, Cameras: cfg.Cameras, Groups: cfg.Groups})
	if rep.Cameras["yard"].Count != 0 || rep.Cameras["door"].Count != 1 || rep.Groups["outside"].Count != 1 {
		t.Fatalf("window edge: %+v", rep)
	}
	// now = at+32 => cutoff = at+2: everything is out.
	rep = lib.People(PeopleConfig{Enabled: true, Now: at.Add(32 * time.Second), Window: 30 * time.Second, Cameras: cfg.Cameras, Groups: cfg.Groups})
	if rep.Cameras["door"].Count != 0 || rep.Groups["outside"].Count != 0 {
		t.Fatalf("expired observations still counted: %+v", rep)
	}

	// An observation refresh (event updated) extends the window without
	// needing the event to end.
	lib.Recognize("door", "e2", at.Add(20*time.Second), []FaceInput{face}, 0.70)
	rep = lib.People(PeopleConfig{Enabled: true, Now: at.Add(45 * time.Second), Window: 30 * time.Second, Cameras: cfg.Cameras, Groups: cfg.Groups})
	if rep.Cameras["door"].Count != 1 || rep.Cameras["door"].People[0].LastSeen != 5020 {
		t.Fatalf("refreshed observation not counted: %+v", rep)
	}
	rep = lib.People(PeopleConfig{Enabled: true, Now: at.Add(51 * time.Second), Window: 30 * time.Second, Cameras: cfg.Cameras, Groups: cfg.Groups})
	if rep.Cameras["door"].Count != 0 {
		t.Fatalf("refreshed observation outlived window: %+v", rep)
	}
}

func TestPeopleGroupsDedupeUnknownClusters(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(6000, 0).UTC()
	// Cosine 0.8 between the two embeddings. With a strict 0.99 threshold
	// they become two unknown clusters, one on each camera.
	v1 := FaceInput{Embedding: Descriptor{1, 0}, Thumbnail: []byte{1}}
	v2 := FaceInput{Embedding: Descriptor{0.8, 0.6}, Thumbnail: []byte{2}}
	a := lib.Recognize("yard", "e1", at, []FaceInput{v1}, 0.99)
	b := lib.Recognize("door", "e2", at.Add(time.Second), []FaceInput{v2}, 0.99)
	if len(a) != 1 || len(b) != 1 || a[0].PersonID == b[0].PersonID {
		t.Fatalf("expected two unknown clusters: %+v %+v", a, b)
	}
	cfg := PeopleConfig{Enabled: true, Now: at.Add(5 * time.Second), Window: 30 * time.Second, MinSimilarity: 0.70,
		Cameras: []string{"yard", "door"}, Groups: map[string][]string{"outside": {"yard", "door"}}}

	rep := lib.People(cfg)
	if rep.Cameras["yard"].Count != 1 || rep.Cameras["door"].Count != 1 {
		t.Fatalf("per-camera counts: %+v", rep.Cameras)
	}
	g := rep.Groups["outside"]
	if g.Count != 1 || len(g.People) != 1 {
		t.Fatalf("similar unknown clusters should dedupe in a group (cosine 0.8 >= 0.70): %+v", g)
	}
	// The kept representative is the most recently seen one (door).
	if g.People[0].ID != b[0].PersonID {
		t.Fatalf("group representative: %+v, want %s", g.People, b[0].PersonID)
	}

	// A stricter similarity no longer merges them.
	cfg.MinSimilarity = 0.90
	rep = lib.People(cfg)
	if g := rep.Groups["outside"]; g.Count != 2 || len(g.People) != 2 {
		t.Fatalf("strict similarity should keep two strangers (0.8 < 0.90): %+v", g)
	}

	// Known people are distinct even when their embeddings are identical.
	lib2 := NewLibrary("")
	k1 := lib2.Enroll("Twin A", Descriptor{1, 0}, []byte{1}, at)
	k2 := lib2.Enroll("Twin B", Descriptor{1, 0}, []byte{2}, at)
	lib2.mu.Lock()
	lib2.obs[obsKey("yard", "k1", k1.ID)] = Observation{PersonID: k1.ID, Camera: "yard", EventID: "k1", At: 6000}
	lib2.obs[obsKey("door", "k2", k2.ID)] = Observation{PersonID: k2.ID, Camera: "door", EventID: "k2", At: 6001}
	lib2.mu.Unlock()
	rep = lib2.People(cfg)
	if g := rep.Groups["outside"]; g.Count != 2 {
		t.Fatalf("known people must not be deduped: %+v", g)
	}
}

func TestLiveAndEventLinks(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(7000, 0).UTC()
	face := sampleInput(t)
	m := lib.Recognize("yard", "e1", at, []FaceInput{face}, 0.70)
	id := m[0].PersonID
	lib.Recognize("door", "e2", at.Add(time.Second), []FaceInput{face}, 0.70)
	lib.Recognize("yard", "e3", at.Add(4*time.Second), []FaceInput{face}, 0.70)

	live := lib.Live(id, at.Add(5*time.Second), 30*time.Second)
	if len(live) != 2 {
		t.Fatalf("live: %+v", live)
	}
	if live[0].Camera != "yard" || live[0].LastSeen != 7004 || live[0].EventID != "e3" || live[0].ThumbnailURL != "/api/aerie/faces/"+id+"/thumbnail.jpg" {
		t.Fatalf("latest live entry: %+v", live[0])
	}
	if live[1].Camera != "door" || live[1].LastSeen != 7001 || live[1].EventID != "e2" {
		t.Fatalf("second live entry: %+v", live[1])
	}
	// Outside the window nothing is live.
	if got := lib.Live(id, at.Add(40*time.Second), 30*time.Second); len(got) != 0 {
		t.Fatalf("expired live: %+v", got)
	}
	if got := lib.Live("p_missing", at, 30*time.Second); len(got) != 0 {
		t.Fatalf("live for unknown person: %+v", got)
	}
	// Default window when 0 is 30 seconds: at 34s, yard at 7004 is exactly
	// on the boundary (included) while door at 7001 is out.
	if got := lib.Live(id, at.Add(34*time.Second), 0); len(got) != 1 || got[0].Camera != "yard" {
		t.Fatalf("default window live: %+v", got)
	}
	if got := lib.Live(id, at.Add(35*time.Second), 0); len(got) != 0 {
		t.Fatalf("expired default window live: %+v", got)
	}
}
