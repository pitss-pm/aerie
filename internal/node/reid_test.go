package node

import (
	"bytes"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
	"time"

	"aerie/internal/detect"
	"aerie/internal/event"
	"aerie/internal/track"
)

func closeTo(got, want float64) bool { return math.Abs(got-want) < 1e-5 }

// personTracks returns the IDs of a camera's tracks, in a steady order.
func personTracks(n *Node, camera string) []string {
	ids := make([]string, 0)
	for id := range n.trackerFor(camera).Tracks() {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

// personTrack follows one person on a camera and starts its event, returning
// the track ID.
func personTrack(t *testing.T, n *Node, camera string, at time.Time, box detect.Box) string {
	t.Helper()
	feedDetections(n, camera, at, 2, detect.Detection{Label: "person", Score: 0.9, Box: box})
	ids := personTracks(n, camera)
	if len(ids) != 1 {
		t.Fatalf("%s has %d tracks, want 1: %v", camera, len(ids), ids)
	}
	n.Events().Start(camera, track.Track{ID: ids[0], Label: "person", Start: at, Updated: at.Add(time.Second),
		Score: 0.9, TopScore: 0.9, Box: box})
	return ids[0]
}

// One person seen by two cameras is tagged once, while two people on one
// camera never share a tag.
func TestMatchMergesAcrossCamerasOnly(t *testing.T) {
	got := match([]sighting{
		{camera: "yard", track: "b", vec: []float32{1, 0}},
		{camera: "door", track: "a", vec: []float32{1, 0}},
	}, 0.6)
	if len(got["yard"]) != 1 || len(got["door"]) != 1 || got["yard"][0] != got["door"][0] {
		t.Fatalf("one person on two cameras: %v", got)
	}
	if tag := got["yard"][0]; !strings.HasPrefix(tag, "~") {
		t.Fatalf("unnamed person tag %q does not start with ~", tag)
	}

	// The same look on the same camera is two people: one camera sees a
	// person once.
	got = match([]sighting{
		{camera: "yard", track: "a", vec: []float32{1, 0}},
		{camera: "yard", track: "b", vec: []float32{1, 0}},
	}, 0.6)
	if len(got["yard"]) != 2 || got["yard"][0] == got["yard"][1] {
		t.Fatalf("two people on one camera shared a tag: %v", got)
	}
}

// A name forces its people together and keeps different names apart, whatever
// the looks say.
func TestMatchNamesForceAndForbid(t *testing.T) {
	got := match([]sighting{
		{camera: "yard", track: "a", name: "alice", vec: []float32{1, 0}},
		{camera: "door", track: "b", name: "alice", vec: []float32{0, 1}},
	}, 0.99)
	if got["yard"][0] != "alice" || got["door"][0] != "alice" {
		t.Fatalf("the same name did not merge: %v", got)
	}

	// A name alone is enough.
	got = match([]sighting{
		{camera: "yard", track: "a", name: "alice"},
		{camera: "door", track: "b", name: "alice"},
	}, 0.6)
	if got["yard"][0] != "alice" || got["door"][0] != "alice" {
		t.Fatalf("the same name without looks did not merge: %v", got)
	}

	got = match([]sighting{
		{camera: "yard", track: "a", name: "alice", vec: []float32{1, 0}},
		{camera: "door", track: "b", name: "bob", vec: []float32{1, 0}},
	}, 0.6)
	if got["yard"][0] == got["door"][0] || got["yard"][0] != "alice" || got["door"][0] != "bob" {
		t.Fatalf("different names merged: %v", got)
	}

	// An unnamed person joins a named one by look.
	got = match([]sighting{
		{camera: "yard", track: "a", name: "alice", vec: []float32{1, 0}},
		{camera: "door", track: "b", vec: []float32{1, 0}},
	}, 0.6)
	if got["door"][0] != "alice" {
		t.Fatalf("an unnamed person did not join the named one: %v", got)
	}
}

// Without a name or a fingerprint there is nothing to tag.
func TestMatchNeedsNameOrLook(t *testing.T) {
	got := match([]sighting{
		{camera: "yard", track: "a"},
		{camera: "door", track: "b", vec: []float32{1, 0}},
	}, 0.6)
	if _, ok := got["yard"]; ok || len(got["door"]) != 1 {
		t.Fatalf("a sighting without name or look was tagged: %v", got)
	}
	if got := match([]sighting{{camera: "yard", track: "a"}}, 0.6); len(got) != 0 {
		t.Fatalf("nothing to identify: %v", got)
	}
}

// Two looks merge at or above the threshold, and stay apart below it.
func TestMatchThreshold(t *testing.T) {
	// Their similarity is exactly 0.5.
	other := []float32{0.5, float32(math.Sqrt(0.75))}
	seen := func() []sighting {
		return []sighting{
			{camera: "yard", track: "a", vec: []float32{1, 0}},
			{camera: "door", track: "b", vec: append([]float32(nil), other...)},
		}
	}
	for _, c := range []struct {
		threshold float64
		merged    bool
	}{
		{0.49, true},
		{0.5, true}, // at the threshold still merges
		{0.51, false},
	} {
		got := match(seen(), c.threshold)
		if merged := got["yard"][0] == got["door"][0]; merged != c.merged {
			t.Fatalf("threshold %v: merged %v, want %v (%v)", c.threshold, merged, c.merged, got)
		}
	}
}

// unit scales to length one and rejects a zero vector; similarity is the dot
// product of two looks of the same length.
func TestUnitAndSimilarity(t *testing.T) {
	if unit([]float32{0, 0}) {
		t.Fatal("a zero vector has a direction")
	}
	v := []float32{3, 4}
	if !unit(v) || !closeTo(float64(v[0]), 0.6) || !closeTo(float64(v[1]), 0.8) {
		t.Fatalf("unit = %v", v)
	}
	if got := similarity([]float32{1, 0}, []float32{0, 1}); got != 0 {
		t.Fatalf("orthogonal similarity = %v", got)
	}
	if got := similarity([]float32{1, 0}, nil); got != -1 {
		t.Fatalf("similarity with nothing = %v", got)
	}
	if got := similarity([]float32{1, 0}, []float32{1, 0, 0}); got != -1 {
		t.Fatalf("similarity of different lengths = %v", got)
	}
}

// A new look is blended with the ones before it, then kept at unit length.
func TestSetLookBlends(t *testing.T) {
	n := testNode(t)
	at := time.Unix(100, 0)
	n.setLook("t", at, []float32{1, 0})
	if look := n.looks["t"]; !look.at.Equal(at) || !closeTo(float64(look.vec[0]), 1) || !closeTo(float64(look.vec[1]), 0) {
		t.Fatalf("first look: %+v", look)
	}

	// 0.7 of the old and 0.3 of the new, scaled back to unit length.
	n.setLook("t", at.Add(time.Second), []float32{0, 1})
	want := []float64{0.7, 0.3}
	norm := math.Hypot(want[0], want[1])
	look := n.looks["t"]
	if !look.at.Equal(at.Add(time.Second)) {
		t.Fatalf("look time %v, want %v", look.at, at.Add(time.Second))
	}
	for i := range want {
		if !closeTo(float64(look.vec[i]), want[i]/norm) {
			t.Fatalf("blended look %v, want %v", look.vec, want)
		}
	}
	if got := math.Hypot(float64(look.vec[0]), float64(look.vec[1])); !closeTo(got, 1) {
		t.Fatalf("look is not unit length: %v", got)
	}
}

// A look of another length replaces the old one; a zero vector is either
// ignored or keeps the direction already known.
func TestSetLookEdges(t *testing.T) {
	n := testNode(t)
	at := time.Unix(200, 0)

	n.setLook("zero", at, []float32{0, 0})
	if _, ok := n.looks["zero"]; ok {
		t.Fatal("a zero look was remembered")
	}

	n.setLook("len", at, []float32{3, 4})
	n.setLook("len", at.Add(time.Second), []float32{0, 1, 0})
	if look := n.looks["len"]; len(look.vec) != 3 || !closeTo(float64(look.vec[1]), 1) {
		t.Fatalf("a longer look was not replaced: %+v", look)
	}

	n.setLook("keep", at, []float32{3, 4})
	n.setLook("keep", at.Add(time.Second), []float32{0, 0})
	look := n.looks["keep"]
	if !look.at.Equal(at.Add(time.Second)) || !closeTo(float64(look.vec[0]), 0.6) || !closeTo(float64(look.vec[1]), 0.8) {
		t.Fatalf("a zero look lost the known direction: %+v", look)
	}
}

// embedStub is a detector that answers Embed, counting what it was sent.
type embedStub struct {
	calls  int
	bodies [][]byte
	status int
	body   string
}

func (s *embedStub) serve(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.calls++
		b, _ := io.ReadAll(r.Body)
		s.bodies = append(s.bodies, b)
		if s.status != 0 {
			w.WriteHeader(s.status)
		}
		body := s.body
		if body == "" {
			body = `{"embedding":[0.6,0.8]}`
		}
		io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return srv
}

// lookAt takes the fingerprint of a person and keeps it until it is old.
func TestLookAtTakesAndReusesFingerprints(t *testing.T) {
	n := testNode(t)
	stub := &embedStub{}
	n.detector = detect.NewRemote(stub.serve(t).URL + "/")
	f := detect.Frame{W: 200, H: 200, Y: make([]byte, 200*200)}
	box := detect.Box{X1: 20, Y1: 10, X2: 80, Y2: 110}
	at := time.Unix(1000, 0)

	n.lookAt("a", at, f, box)
	if stub.calls != 1 {
		t.Fatalf("embed calls = %d, want 1", stub.calls)
	}
	if want := detect.Crop(f, box, detect.PersonWidth, detect.PersonHeight); !bytes.Equal(stub.bodies[0], want) {
		t.Fatalf("sent %d bytes, want the %dx%d person crop (%d bytes)",
			len(stub.bodies[0]), detect.PersonWidth, detect.PersonHeight, len(want))
	}
	look := n.looks["a"]
	if !look.at.Equal(at) || !closeTo(float64(look.vec[0]), 0.6) || !closeTo(float64(look.vec[1]), 0.8) {
		t.Fatalf("look: %+v", look)
	}

	// Just before lookEvery the fingerprint is fresh; at lookEvery it is
	// renewed.
	n.lookAt("a", at.Add(lookEvery-time.Millisecond), f, box)
	if stub.calls != 1 {
		t.Fatalf("a fresh fingerprint was taken again: %d calls", stub.calls)
	}
	n.lookAt("a", at.Add(lookEvery), f, box)
	if stub.calls != 2 {
		t.Fatalf("an old fingerprint was not renewed: %d calls", stub.calls)
	}
	if got := n.looks["a"].at; !got.Equal(at.Add(lookEvery)) {
		t.Fatalf("renewed look at %v, want %v", got, at.Add(lookEvery))
	}
}

// Boxes shorter than lookMinHeight are not worth a fingerprint; the size is
// the height of the person in the analysed picture.
func TestLookAtSkipsSmallBoxes(t *testing.T) {
	n := testNode(t)
	stub := &embedStub{}
	n.detector = detect.NewRemote(stub.serve(t).URL)
	f := detect.Frame{W: 100, H: 100, Y: make([]byte, 100*100)}
	at := time.Unix(1100, 0)

	short := detect.Box{X1: 10, Y1: 10, X2: 90, Y2: 10 + lookMinHeight - 1}
	n.lookAt("short", at, f, short)
	if stub.calls != 0 {
		t.Fatalf("a short person was embedded: %d calls", stub.calls)
	}

	// Exactly the minimum is tall enough, however narrow.
	tall := detect.Box{X1: 10, Y1: 10, X2: 20, Y2: 10 + lookMinHeight}
	n.lookAt("tall", at, f, tall)
	if stub.calls != 1 {
		t.Fatalf("a person at the minimum height was skipped: %d calls", stub.calls)
	}
}

// A detector error leaves the look as it was, and does not make it fresh.
func TestLookAtKeepsNothingOnDetectorError(t *testing.T) {
	n := testNode(t)
	stub := &embedStub{status: http.StatusBadGateway, body: "nope"}
	n.detector = detect.NewRemote(stub.serve(t).URL)
	f := detect.Frame{W: 64, H: 64, Y: make([]byte, 64*64)}
	box := detect.Box{X1: 8, Y1: 8, X2: 40, Y2: 60}
	at := time.Unix(1200, 0)

	n.lookAt("a", at, f, box)
	if _, ok := n.looks["a"]; ok {
		t.Fatal("a failed embedding was remembered")
	}
	if !n.lookDue("a", at) {
		t.Fatal("a failed embedding made the track look fresh")
	}

	// An older look survives a failed renewal.
	n.setLook("b", at, []float32{1, 0})
	n.lookAt("b", at.Add(lookEvery), f, box)
	look := n.looks["b"]
	if !look.at.Equal(at) || !closeTo(float64(look.vec[0]), 1) || !closeTo(float64(look.vec[1]), 0) {
		t.Fatalf("a failed renewal changed the look: %+v", look)
	}
}

// Without a detector there is nothing to embed against.
func TestLookAtWithoutDetector(t *testing.T) {
	n := testNode(t)
	n.lookAt("a", time.Unix(1300, 0), detect.Frame{W: 10, H: 10, Y: make([]byte, 100)}, detect.Box{X1: 0, Y1: 0, X2: 10, Y2: 60})
	if _, ok := n.looks["a"]; ok {
		t.Fatal("a look was taken without a detector")
	}
}

// identities tags one person seen by two cameras the same, and known reports
// those tags per camera.
func TestIdentitiesMergesLooksAcrossCameras(t *testing.T) {
	n := testNode(t)
	n.cfg.Node.Detector.SamePerson = 0.6
	at := time.Now()
	yard := personTrack(t, n, "yard", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	door := personTrack(t, n, "door", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	n.setLook(yard, at, []float32{0.6, 0.8})
	n.setLook(door, at, []float32{0.6, 0.8})

	now := at.Add(2 * time.Second)
	got := n.identities(now)
	if len(got["yard"]) != 1 || len(got["door"]) != 1 || got["yard"][0] != got["door"][0] {
		t.Fatalf("one person on two cameras: %v", got)
	}
	if tag := got["yard"][0]; !strings.HasPrefix(tag, "~") {
		t.Fatalf("appearance tag %q does not start with ~", tag)
	}
	if known := n.known("yard", now); len(known) != 1 || known[0] != got["yard"][0] {
		t.Fatalf("known = %v, want %v", known, got["yard"])
	}
	if known := n.known("nowhere", now); known != nil {
		t.Fatalf("a camera without tracks knows %v", known)
	}
}

// The node's same_person setting is the threshold of its identities.
func TestIdentitiesUsesSamePersonThreshold(t *testing.T) {
	n := testNode(t)
	at := time.Now()
	yard := personTrack(t, n, "yard", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	door := personTrack(t, n, "door", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	n.setLook(yard, at, []float32{1, 0})
	n.setLook(door, at, []float32{0.6, 0.8}) // similarity 0.6
	now := at.Add(2 * time.Second)

	n.cfg.Node.Detector.SamePerson = 0.7
	if got := n.identities(now); got["yard"][0] == got["door"][0] {
		t.Fatalf("looks merged above the threshold: %v", got)
	}
	n.cfg.Node.Detector.SamePerson = 0.5
	if got := n.identities(now); got["yard"][0] != got["door"][0] {
		t.Fatalf("looks did not merge below the threshold: %v", got)
	}
}

// A named face gives its person the name's tag, shared by every camera and
// node, and a name still merges people whose looks differ.
func TestIdentitiesUsesNames(t *testing.T) {
	n := testNode(t)
	at := time.Now()
	yard := personTrack(t, n, "yard", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	door := personTrack(t, n, "door", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	n.setLook(yard, at, []float32{1, 0})
	n.setLook(door, at, []float32{0, 1})
	n.Events().MergeFaces(yard, []event.Face{{PersonID: "p1", Name: "Alice", Known: true, Score: 0.8}})
	n.Events().MergeFaces(door, []event.Face{{PersonID: "p2", Name: "Alice", Known: true, Score: 0.9}})

	got := n.identities(at.Add(2 * time.Second))
	want := n.personTag("Alice")
	if got["yard"][0] != want || got["door"][0] != want {
		t.Fatalf("named people = %v, want %q on both", got, want)
	}
	if strings.HasPrefix(want, "~") {
		t.Fatalf("a name's tag %q looks node-local", want)
	}

	// Different names stay apart even with the same look.
	n.Events().MergeFaces(door, []event.Face{{PersonID: "p3", Name: "Bob", Known: true, Score: 0.95}})
	got = n.identities(at.Add(2 * time.Second))
	if got["yard"][0] == got["door"][0] {
		t.Fatalf("different names merged: %v", got)
	}
}

// Faces without a name, or not recognized, are no tag: one person can have
// several unknown clusters.
func TestIdentitiesIgnoresUnnamedFaces(t *testing.T) {
	n := testNode(t)
	at := time.Now()
	id := personTrack(t, n, "yard", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	n.Events().MergeFaces(id, []event.Face{{PersonID: "p1", Name: "", Known: true, Score: 0.9}})
	if got := n.identities(at.Add(2 * time.Second)); got["yard"] != nil {
		t.Fatalf("a nameless face was tagged: %v", got)
	}
	n.Events().MergeFaces(id, []event.Face{{PersonID: "p2", Name: "Alice", Known: false, Score: 0.95}})
	if got := n.identities(at.Add(2 * time.Second)); got["yard"] != nil {
		t.Fatalf("an unrecognized name was tagged: %v", got)
	}

	// The strongest known face names the person.
	n.Events().MergeFaces(id, []event.Face{
		{PersonID: "p3", Name: "Alice", Known: true, Score: 0.7},
		{PersonID: "p4", Name: "Bob", Known: true, Score: 0.9},
	})
	if got := n.identities(at.Add(2 * time.Second)); len(got["yard"]) != 1 || got["yard"][0] != n.personTag("Bob") {
		t.Fatalf("the strongest face did not win: %v", got)
	}
}

// A track not seen for personsSeen drops out of identities.
func TestIdentitiesForgetsStaleTracks(t *testing.T) {
	n := testNode(t)
	at := time.Now()
	id := personTrack(t, n, "yard", at, detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100})
	n.setLook(id, at, []float32{1, 0})
	if got := n.identities(at.Add(time.Second + personsSeen)); got["yard"] != nil {
		t.Fatalf("a stale track is still identified: %v", got)
	}
}

// personTag is steady for one name, whatever its case or padding, so nodes
// with different face libraries still agree.
func TestPersonTag(t *testing.T) {
	n := testNode(t)
	alice := n.personTag("Alice")
	if alice == "" || strings.HasPrefix(alice, "~") {
		t.Fatalf("tag %q", alice)
	}
	if alice != n.personTag("  alice ") || alice != n.personTag("ALICE") {
		t.Fatal("the same name has different tags")
	}
	if alice == n.personTag("Bob") {
		t.Fatal("two names share a tag")
	}
}

// A track's look is dropped when the track ends, and kept until then.
func TestLookForgottenWhenTrackEnds(t *testing.T) {
	n := testNode(t)
	at := time.Now()
	const w, h = 160, 120
	frame := make([]byte, w*h)
	box := detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100}
	det := detect.Detection{Label: "person", Score: 0.9, Box: box}
	for i := range 2 {
		n.follow("yard", at.Add(time.Duration(i)*time.Second), frame, w, h, []detect.Detection{det})
	}
	ids := personTracks(n, "yard")
	if len(ids) != 1 {
		t.Fatalf("tracks = %v", ids)
	}
	id := ids[0]
	n.setLook(id, at.Add(time.Second), []float32{1, 0})

	// MaxDisappeared misses leave the track (and its look) alive.
	for i := range track.DefaultConfig().MaxDisappeared {
		n.follow("yard", at.Add(time.Duration(i+2)*time.Second), frame, w, h, nil)
	}
	if _, ok := n.looks[id]; !ok {
		t.Fatal("the look was forgotten before the track ended")
	}

	// One more ends it.
	n.follow("yard", at.Add(time.Duration(track.DefaultConfig().MaxDisappeared+2)*time.Second), frame, w, h, nil)
	if _, ok := n.looks[id]; ok {
		t.Fatal("the look was kept after the track ended")
	}
}
