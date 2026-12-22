package faces

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func vec(vals ...float32) FaceInput {
	return FaceInput{Embedding: Descriptor(vals), Thumbnail: []byte{1}}
}

// recognizeOne feeds one face and returns the person it joined or started.
func recognizeOne(t *testing.T, lib *Library, camera, eventID string, at time.Time, minSim float64, in FaceInput) string {
	t.Helper()
	m := lib.Recognize(camera, eventID, at, []FaceInput{in}, minSim)
	if len(m) != 1 {
		t.Fatalf("recognize %s: %+v", eventID, m)
	}
	return m[0].PersonID
}

// Two unknown clusters whose founding faces are not alike enough merge when a
// later look of one is alike to the other.
func TestMergeSimilarMergesUnknownsByLaterSample(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10000, 0).UTC()
	a, b, c := vec(1, 0, 0), vec(0.6, 0.8, 0), vec(0.8660254, 0.5, 0)
	if Similarity(a.Embedding, b.Embedding) >= 0.75 {
		t.Fatal("test anchors are already above the merge threshold")
	}
	idA := recognizeOne(t, lib, "yard", "e1", at, 0.70, a)
	idB := recognizeOne(t, lib, "door", "e2", at.Add(time.Second), 0.99, b)
	// c is closest to b, so it becomes one of b's later looks instead of a
	// new cluster, while staying well below the "same face" cutoff.
	if id := recognizeOne(t, lib, "gate", "e3", at.Add(2*time.Second), 0.70, c); id != idB {
		t.Fatalf("later look joined %s, want %s", id, idB)
	}

	merged := lib.MergeSimilar(0.75)
	if len(merged) != 1 || merged[0].From != idA || merged[0].Into != idB {
		t.Fatalf("merged: %+v", merged)
	}
	sum, ok := lib.Summary(idB)
	if !ok || sum.FaceCount != 3 || sum.EventCount != 3 {
		t.Fatalf("survivor summary: %+v ok=%v", sum, ok)
	}
	if _, ok := lib.Summary(idA); ok {
		t.Fatal("merged-away cluster is still listed")
	}
}

// An unnamed cluster alike to a named person is folded into that person.
func TestMergeSimilarMergesUnknownIntoNamed(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10100, 0).UTC()
	alice := lib.Enroll("Alice", Descriptor{1, 0, 0}, []byte("thumb"), at)
	unknown := recognizeOne(t, lib, "yard", "e1", at.Add(time.Second), 0.99, vec(0.8, 0.6, 0))

	merged := lib.MergeSimilar(0.75)
	if len(merged) != 1 || merged[0].From != unknown || merged[0].Into != alice.ID ||
		merged[0].Name != "Alice" || !merged[0].Known {
		t.Fatalf("merged: %+v", merged)
	}
	sum, ok := lib.Summary(alice.ID)
	if !ok || !sum.Known || sum.FaceCount != 2 || sum.EventCount != 1 {
		t.Fatalf("named survivor: %+v ok=%v", sum, ok)
	}
}

// Named people stay separate even when their faces are identical.
func TestMergeSimilarNeverMergesNamedPeople(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10200, 0).UTC()
	a := lib.Enroll("Alice", Descriptor{1, 0, 0}, nil, at)
	b := lib.Enroll("Bob", Descriptor{1, 0, 0}, nil, at)

	if merged := lib.MergeSimilar(0.1); len(merged) != 0 {
		t.Fatalf("named people merged: %+v", merged)
	}
	if len(lib.List()) != 2 {
		t.Fatalf("named people: %+v", lib.List())
	}
	if _, ok := lib.Summary(a.ID); !ok {
		t.Fatal("Alice disappeared")
	}
	if _, ok := lib.Summary(b.ID); !ok {
		t.Fatal("Bob disappeared")
	}
}

// A run of look-alikes does not chain strangers together: c is alike to b and
// b to a, but c is not alike enough to a to follow b in one run.
func TestMergeSimilarDoesNotChain(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10300, 0).UTC()
	a, b, c := vec(1, 0), vec(0.8, 0.6), vec(0.28, 0.96)
	if Similarity(b.Embedding, c.Embedding) < 0.75 || Similarity(a.Embedding, c.Embedding) >= 0.75 {
		t.Fatal("test vectors do not describe a chain")
	}
	idA := recognizeOne(t, lib, "cam", "e1", at, 0.99, a)
	idB := recognizeOne(t, lib, "cam", "e2", at.Add(time.Second), 0.99, b)
	idC := recognizeOne(t, lib, "cam", "e3", at.Add(2*time.Second), 0.99, c)

	merged := lib.MergeSimilar(0.75)
	if len(merged) != 1 || merged[0].From != idB || merged[0].Into != idA {
		t.Fatalf("merged: %+v", merged)
	}
	if _, ok := lib.Summary(idC); !ok {
		t.Fatal("c chained through b into a")
	}
}

// A threshold of 1 switches merging off even for identical anchors, and
// anything above the actual similarity merges nothing; below it, they merge.
func TestMergeSimilarThresholds(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10400, 0).UTC()
	recognizeOne(t, lib, "cam", "e1", at, 0.99, vec(1, 0))
	recognizeOne(t, lib, "cam", "e2", at.Add(time.Second), 0.99, vec(0.8, 0.6))

	for _, minSim := range []float64{0, 0.81, 1} {
		if merged := lib.MergeSimilar(minSim); len(merged) != 0 {
			t.Fatalf("minSim %v merged %+v", minSim, merged)
		}
	}
	if len(lib.List()) != 2 {
		t.Fatalf("thresholds changed the library: %+v", lib.List())
	}
	if merged := lib.MergeSimilar(0.75); len(merged) != 1 {
		t.Fatalf("threshold below the similarity did not merge: %+v", merged)
	}
}

// At exactly 1 the threshold means off: even an identical unknown and named
// face stay apart. Lowering it lets the unknown join the named person.
func TestMergeSimilarOneSwitchesOff(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10450, 0).UTC()
	unknown := recognizeOne(t, lib, "cam", "e1", at, 0.70, vec(1, 0))
	lib.Enroll("Alice", Descriptor{1, 0}, nil, at)

	if merged := lib.MergeSimilar(1); len(merged) != 0 {
		t.Fatalf("threshold 1 merged: %+v", merged)
	}
	if _, ok := lib.Summary(unknown); !ok {
		t.Fatal("threshold 1 folded the unknown away")
	}
	if merged := lib.MergeSimilar(0.75); len(merged) != 1 {
		t.Fatalf("lower threshold did not merge: %+v", merged)
	}
}

// Counts, cameras, events, observations and aliases all move to the survivor.
func TestMergeSimilarMovesCountsEventsAndObservations(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10500, 0).UTC()
	a, b := vec(1, 0, 0), vec(0.8, 0.6, 0)
	idA := recognizeOne(t, lib, "yard", "e1", at, 0.70, a)
	recognizeOne(t, lib, "yard", "e2", at.Add(time.Second), 0.70, a)
	idB := recognizeOne(t, lib, "door", "e3", at.Add(2*time.Second), 0.99, b)
	recognizeOne(t, lib, "door", "e4", at.Add(3*time.Second), 0.99, b)

	merged := lib.MergeSimilar(0.75)
	if len(merged) != 1 || merged[0].From != idB || merged[0].Into != idA {
		t.Fatalf("merged: %+v", merged)
	}
	sum, ok := lib.Summary(idA)
	if !ok || sum.FaceCount != 4 || sum.EventCount != 4 || sum.FirstSeen != 10500 || sum.LastSeen != 10503 ||
		strings.Join(sum.Cameras, ",") != "door,yard" {
		t.Fatalf("survivor summary: %+v ok=%v", sum, ok)
	}
	if ids := lib.EventIDs(idA); strings.Join(ids, ",") != "e1,e2,e3,e4" {
		t.Fatalf("event ids: %v", ids)
	}
	live := lib.Live(idA, at.Add(4*time.Second), 30*time.Second)
	if len(live) != 2 || live[0].Camera != "door" || live[0].EventID != "e4" ||
		live[1].Camera != "yard" || live[1].EventID != "e2" {
		t.Fatalf("live after merge: %+v", live)
	}
	if live := lib.Live(idB, at.Add(4*time.Second), 30*time.Second); len(live) != 0 {
		t.Fatalf("merged-away person is still live: %+v", live)
	}
	lib.mu.Lock()
	aliases := append([]Descriptor(nil), lib.people[idA].Aliases...)
	lib.mu.Unlock()
	if len(aliases) != 1 || Similarity(aliases[0], b.Embedding) < 0.99 {
		t.Fatalf("merged-away anchor not kept as an alias: %+v", aliases)
	}
}

// The merged library is written to faces.json and read back as one person.
func TestMergeSimilarPersists(t *testing.T) {
	path := filepath.Join(t.TempDir(), "faces.json")
	lib := NewLibrary(path)
	at := time.Unix(10600, 0).UTC()
	idA := recognizeOne(t, lib, "yard", "e1", at, 0.70, vec(1, 0, 0))
	recognizeOne(t, lib, "door", "e2", at.Add(time.Second), 0.99, vec(0.8, 0.6, 0))
	if merged := lib.MergeSimilar(0.75); len(merged) != 1 || merged[0].Into != idA {
		t.Fatalf("merged: %+v", merged)
	}

	re := NewLibrary(path)
	list := re.List()
	if len(list) != 1 || list[0].ID != idA || list[0].FaceCount != 2 || list[0].EventCount != 2 ||
		strings.Join(list[0].Cameras, ",") != "door,yard" {
		t.Fatalf("reloaded library: %+v", list)
	}
	if merged := re.MergeSimilar(0.75); len(merged) != 0 {
		t.Fatalf("reloaded library merged again: %+v", merged)
	}
}

// A face like the founding face of a merged-away cluster joins the survivor
// through the alias.
func TestMergeSimilarAliasMatchesMergedAwayAnchor(t *testing.T) {
	lib := NewLibrary("")
	at := time.Unix(10700, 0).UTC()
	a, b := vec(1, 0, 0), vec(0.8, 0.6, 0)
	idA := recognizeOne(t, lib, "yard", "e1", at, 0.70, a)
	idB := recognizeOne(t, lib, "door", "e2", at.Add(time.Second), 0.99, b)
	if merged := lib.MergeSimilar(0.75); len(merged) != 1 || merged[0].From != idB || merged[0].Into != idA {
		t.Fatalf("merged: %+v", merged)
	}

	m := lib.Recognize("yard", "e3", at.Add(2*time.Second), []FaceInput{b}, 0.70)
	if len(m) != 1 || m[0].PersonID != idA || m[0].Score < 0.99 {
		t.Fatalf("merged-away anchor did not join the survivor: %+v", m)
	}
}
