package node

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/event"
	"aerie/internal/faces"
	"aerie/internal/motion"
	"aerie/internal/track"
)

// sampleFrame loads the bundled face portrait as a luma frame.
func sampleFrame(t *testing.T) ([]byte, int, int) {
	t.Helper()
	b, err := os.ReadFile("../faces/testdata/sample.jpg")
	if err != nil {
		t.Fatal(err)
	}
	img, err := faces.DecodeImage(b)
	if err != nil {
		t.Fatal(err)
	}
	gray, w, h := faces.GrayOf(img)
	if len(gray) != w*h || len(gray) == 0 {
		t.Fatalf("bad sample frame: %dx%d len %d", w, h, len(gray))
	}
	return gray, w, h
}

func startTestEvent(n *Node, camera, id string, at time.Time) event.Event {
	return n.Events().Start(camera, track.Track{
		ID: id, Label: "motion", Start: at, Updated: at, Score: 0.9, TopScore: 0.9,
		Box: detect.Box{X1: 10, Y1: 10, X2: 110, Y2: 110},
	})
}

// Camera groups are validated: trimmed names of 1..64 characters, known
// non-empty cameras, deduplicated, and nil becomes an empty object. Invalid
// groups are BadSetting errors that change nothing.
func TestGroupsValidationAndPersistence(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	n := testNodeWith(t, ", settings_file: "+file)
	before := n.Extras()
	if before.Groups != nil || before.PeopleOn() {
		t.Fatalf("initial extras: %+v", before)
	}

	bad := []map[string][]string{
		{"": {"yard"}},
		{"   ": {"yard"}},
		{strings.Repeat("x", 65): {"yard"}},
		{"outside": {"yard", ""}},
		{"outside": {"yard", "   "}},
		{"outside": {"yard", "garage"}},
		{"a": {"yard"}, " a ": {"door"}},
	}
	for _, g := range bad {
		err := n.SetExtras(config.ExtraSetting{Groups: g})
		var badSetting BadSetting
		if !errors.As(err, &badSetting) {
			t.Fatalf("groups %#v: got %v, want BadSetting", g, err)
		}
		if !reflect.DeepEqual(n.Extras(), before) {
			t.Fatalf("invalid groups %#v changed extras: %+v", g, n.Extras())
		}
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatalf("invalid groups created the settings file: %v", err)
	}

	on := true
	valid := map[string][]string{
		"  outside  ":           {"yard", "door", "yard"},
		"empty":                 {},
		strings.Repeat("é", 64): {"door"},
	}
	if err := n.SetExtras(config.ExtraSetting{People: &on, Groups: valid}); err != nil {
		t.Fatalf("valid groups rejected: %v", err)
	}
	got := n.Extras()
	if !got.PeopleOn() {
		t.Fatal("people switch not stored")
	}
	want := map[string][]string{
		"outside":               {"yard", "door"},
		"empty":                 {},
		strings.Repeat("é", 64): {"door"},
	}
	if !reflect.DeepEqual(got.Groups, want) {
		t.Fatalf("normalized groups: %#v, want %#v", got.Groups, want)
	}
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Extras == nil || !saved.Extras.PeopleOn() || !reflect.DeepEqual(saved.Extras.Groups, want) {
		t.Fatalf("groups were not persisted: %+v", saved.Extras)
	}

	// Omitting groups clears them and stores an empty, non-nil map.
	if err := n.SetExtras(config.ExtraSetting{People: &on}); err != nil {
		t.Fatal(err)
	}
	if g := n.Extras().Groups; g == nil || len(g) != 0 {
		t.Fatalf("nil groups should become an empty map: %#v", g)
	}
}

// Changing the people counter, camera groups or face sensitivity must not
// reconnect cameras; motion sensitivity still does.
func TestPeopleAndFaceSensitivityDoNotRestartCameras(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	n := testNodeWith(t, ", settings_file: "+file)
	on, off := true, false

	attachFakeRunner(n, "yard")
	err := n.SetExtras(config.ExtraSetting{
		People: &on,
		Groups: map[string][]string{"outside": {"yard", "door"}},
		Sensitivity: config.SensitivitySetting{
			FaceMinSize: 40, PeopleMinSimilarity: 0.85, PeopleWindowSeconds: 60,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !n.hasRunner("yard") {
		t.Fatal("people/groups/face sensitivity change restarted cameras")
	}
	sens := n.Extras().Sensitivity
	if sens.FaceMinSize != 40 || sens.PeopleMinSimilarity != 0.85 || sens.PeopleWindowSeconds != 60 {
		t.Fatalf("face sensitivity not stored: %+v", sens)
	}

	// Changing only the other face sensitivity values still reconnects nothing.
	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{
		People: &off,
		Groups: map[string][]string{"outside": {"door"}},
		Sensitivity: config.SensitivitySetting{
			FaceMinSize: 24, PeopleMinSimilarity: 0.70, PeopleWindowSeconds: 30,
		},
	}); err != nil {
		t.Fatal(err)
	}
	if !n.hasRunner("yard") || n.Extras().PeopleOn() {
		t.Fatalf("second face-only change restarted or lost setting: %+v", n.Extras())
	}

	// Motion sensitivity still reconnects cameras.
	attachFakeRunner(n, "yard")
	if err := n.SetExtras(config.ExtraSetting{
		People: &off,
		Groups: map[string][]string{"outside": {"door"}},
		Sensitivity: config.SensitivitySetting{
			MotionThreshold: 60, FaceMinSize: 24, PeopleMinSimilarity: 0.70, PeopleWindowSeconds: 30,
		},
	}); err != nil {
		t.Fatal(err)
	}
	if n.hasRunner("yard") {
		t.Fatal("motion threshold change did not restart cameras")
	}

	// Persisted sensitivity round-trips.
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Extras == nil || saved.Extras.Sensitivity.FaceMinSize != 24 ||
		saved.Extras.Sensitivity.PeopleMinSimilarity != 0.70 || saved.Extras.Sensitivity.PeopleWindowSeconds != 30 ||
		saved.Extras.Groups["outside"][0] != "door" {
		t.Fatalf("saved extras: %+v", saved.Extras)
	}
}

// Face observations update the people counter, respect its window, refresh
// on updates, link to events and can be renamed and deleted.
func TestPeopleCounterAndFaceEvents(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	n := testNodeWith(t, ", settings_file: "+file)
	gray, w, h := sampleFrame(t)
	at := time.Now().Truncate(time.Second)
	atSec := float64(at.UnixMilli()) / 1000
	// Faces are still detected, linked to events and observed while the
	// counter is switched off; only the counter report says disabled.
	e0 := startTestEvent(n, "yard", "e0", at.Add(-2*time.Second))
	m0 := n.ProcessFaces("yard", e0.ID, at.Add(-2*time.Second), gray, w, h)
	if len(m0) != 1 {
		t.Fatalf("faces while counter off: %+v", m0)
	}
	if e, _ := n.Events().Get("e0"); len(e.Faces) != 1 {
		t.Fatalf("faces not linked while counter off: %+v", e.Faces)
	}
	off := n.PeopleAt(at)
	if off.Enabled || len(off.Cameras) != 0 || len(off.Groups) != 0 || off.UpdatedAt != atSec {
		t.Fatalf("default people report: %+v", off)
	}
	raw, _ := json.Marshal(off)
	if !strings.Contains(string(raw), `"cameras":{}`) || !strings.Contains(string(raw), `"groups":{}`) {
		t.Fatalf("disabled report JSON: %s", raw)
	}

	// Enabling the counter shows the observation made while it was off.
	on := true
	if err := n.SetExtras(config.ExtraSetting{
		People: &on,
		Groups: map[string][]string{"outside": {"yard", "door"}, "empty": {}},
	}); err != nil {
		t.Fatal(err)
	}
	if rep := n.PeopleAt(at); !rep.Enabled || rep.Cameras["yard"].Count != 1 || rep.Cameras["yard"].People[0].LastSeen != atSec-2 {
		t.Fatalf("observation while off not counted after enabling: %+v", rep)
	}

	e1 := startTestEvent(n, "yard", "e1", at)
	matched := n.ProcessFaces("yard", e1.ID, at, gray, w, h)
	if len(matched) != 1 || matched[0].PersonID != m0[0].PersonID {
		t.Fatalf("faces on yard event: %+v, want %s", matched, m0[0].PersonID)
	}
	personID := matched[0].PersonID
	if !strings.HasPrefix(personID, "p_") || matched[0].Known || matched[0].Name != "" || matched[0].Score < 0.99 {
		t.Fatalf("match: %+v", matched[0])
	}
	// The event now carries the face.
	got, _ := n.Events().Get("e1")
	if len(got.Faces) != 1 || got.Faces[0].PersonID != personID || got.Faces[0].Score < 0.99 {
		t.Fatalf("event faces: %+v", got.Faces)
	}

	e2 := startTestEvent(n, "door", "e2", at.Add(time.Second))
	matched = n.ProcessFaces("door", e2.ID, at.Add(time.Second), gray, w, h)
	if len(matched) != 1 || matched[0].PersonID != personID || matched[0].Score < 0.99 {
		t.Fatalf("same face on door should match the same person: %+v", matched)
	}

	rep := n.PeopleAt(at.Add(5 * time.Second))
	if !rep.Enabled || rep.UpdatedAt != atSec+5 {
		t.Fatalf("people report: %+v", rep)
	}
	for _, cam := range []string{"yard", "door"} {
		c, ok := rep.Cameras[cam]
		if !ok || c.Count != 1 || len(c.People) != 1 || c.People[0].ID != personID || c.People[0].Known ||
			c.People[0].Name != "" || c.People[0].ThumbnailURL != "/api/aerie/faces/"+personID+"/thumbnail.jpg" {
			t.Fatalf("camera %s: %+v (ok=%v)", cam, c, ok)
		}
	}
	if rep.Cameras["yard"].People[0].LastSeen != atSec || rep.Cameras["door"].People[0].LastSeen != atSec+1 {
		t.Fatalf("last seen: %+v", rep.Cameras)
	}
	if g := rep.Groups["outside"]; g.Count != 1 || len(g.People) != 1 || g.People[0].ID != personID ||
		strings.Join(g.Cameras, ",") != "yard,door" {
		t.Fatalf("outside group: %+v", g)
	}
	if g, ok := rep.Groups["empty"]; !ok || g.Count != 0 || g.Cameras == nil || g.People == nil || len(g.Cameras) != 0 {
		t.Fatalf("empty group: %+v (ok=%v)", g, ok)
	}

	// Window expires: both observations are older than 30 seconds.
	rep = n.PeopleAt(at.Add(32 * time.Second))
	if rep.Cameras["yard"].Count != 0 || rep.Cameras["door"].Count != 0 || rep.Groups["outside"].Count != 0 {
		t.Fatalf("expired observations still counted: %+v", rep)
	}

	// Updating the door event refreshes its observation; the ended/old yard
	// one stays expired and the group follows the door camera.
	matched = n.ProcessFaces("door", e2.ID, at.Add(20*time.Second), gray, w, h)
	if len(matched) != 1 || matched[0].PersonID != personID {
		t.Fatalf("refresh match: %+v", matched)
	}
	rep = n.PeopleAt(at.Add(45 * time.Second))
	if rep.Cameras["yard"].Count != 0 || rep.Cameras["door"].Count != 1 || rep.Groups["outside"].Count != 1 ||
		rep.Cameras["door"].People[0].LastSeen != atSec+20 {
		t.Fatalf("refresh: %+v", rep)
	}
	rep = n.PeopleAt(at.Add(51 * time.Second))
	if rep.Cameras["door"].Count != 0 || rep.Groups["outside"].Count != 0 {
		t.Fatalf("refresh outlived window: %+v", rep)
	}

	// Face filter on events: all events of the person match, others filter
	// with a different id.
	list := n.Events().List(event.Filter{Face: personID})
	if len(list) != 3 {
		t.Fatalf("events for person: %d %+v", len(list), list)
	}
	if other := n.Events().List(event.Filter{Face: "p_someone_else"}); len(other) != 0 {
		t.Fatalf("events for another person: %+v", other)
	}

	// Renaming updates the library and the events showing the person.
	renamed, ok := n.RenameFace(personID, "  Alice  ")
	if !ok || !renamed.Known || renamed.Name != "Alice" || renamed.ThumbnailURL == "" {
		t.Fatalf("rename: %+v ok=%v", renamed, ok)
	}
	for _, id := range []string{"e0", "e1", "e2"} {
		e, _ := n.Events().Get(id)
		if len(e.Faces) != 1 || e.Faces[0].PersonID != personID || !e.Faces[0].Known || e.Faces[0].Name != "Alice" {
			t.Fatalf("event %s after rename: %+v", id, e.Faces)
		}
	}
	if _, ok := n.RenameFace(personID, "   "); ok {
		t.Fatal("blank rename accepted")
	}
	if _, ok := n.RenameFace("p_missing", "Bob"); ok {
		t.Fatal("rename of missing person succeeded")
	}

	// Enrolling a new known person adds a second library entry.
	lib := n.FaceLibrary()
	emb := faces.EmbedGray(gray, w, h, faces.DetectGray(gray, w, h, 0)[0].Box)
	enrolled := n.EnrollFace("Bob", emb, nil, at)
	if !enrolled.Known || enrolled.Name != "Bob" || len(lib.List()) != 2 {
		t.Fatalf("enroll: %+v, list %+v", enrolled, lib.List())
	}

	// Deleting removes the links from events and stops counting the person.
	if !n.DeleteFace(personID) {
		t.Fatal("delete failed")
	}
	if n.DeleteFace(personID) {
		t.Fatal("second delete succeeded")
	}
	for _, id := range []string{"e0", "e1", "e2"} {
		e, _ := n.Events().Get(id)
		if len(e.Faces) != 0 {
			t.Fatalf("event %s kept faces after delete: %+v", id, e.Faces)
		}
	}
	if got := n.Events().List(event.Filter{Face: personID}); len(got) != 0 {
		t.Fatalf("deleted person still filters events: %+v", got)
	}
	rep = n.PeopleAt(at.Add(45 * time.Second))
	if rep.Cameras["door"].Count != 0 || rep.Groups["outside"].Count != 0 {
		t.Fatalf("deleted person still counted: %+v", rep)
	}
	if len(lib.List()) != 1 || lib.List()[0].Name != "Bob" {
		t.Fatalf("library after delete: %+v", lib.List())
	}
}

// A min similarity that is too strict splits similar frames into separate
// unknown clusters; with the default threshold the same face joins one
// cluster, and the group dedupe merges close unknown clusters across cameras.
func TestPeopleGroupDedupesUnknownClusters(t *testing.T) {
	n := testNodeWith(t, "")
	on := true
	if err := n.SetExtras(config.ExtraSetting{
		People:      &on,
		Groups:      map[string][]string{"outside": {"yard", "door"}},
		Sensitivity: config.SensitivitySetting{PeopleMinSimilarity: 0.70},
	}); err != nil {
		t.Fatal(err)
	}
	gray, w, h := sampleFrame(t)
	small := make([]byte, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			small[y*w+x] = gray[max(y-3, 0)*w+max(x-3, 0)]
		}
	}
	at := time.Now().Truncate(time.Second)

	// Strict threshold: create one unknown cluster on each camera.
	if err := n.SetExtras(config.ExtraSetting{
		People:      &on,
		Groups:      map[string][]string{"outside": {"yard", "door"}},
		Sensitivity: config.SensitivitySetting{PeopleMinSimilarity: 0.99},
	}); err != nil {
		t.Fatal(err)
	}
	e1 := startTestEvent(n, "yard", "e1", at)
	e2 := startTestEvent(n, "door", "e2", at.Add(time.Second))
	// With the default threshold the two similar unknown clusters dedupe
	// into one person in the group.
	if err := n.SetExtras(config.ExtraSetting{
		People:      &on,
		Groups:      map[string][]string{"outside": {"yard", "door"}},
		Sensitivity: config.SensitivitySetting{PeopleMinSimilarity: 0.99},
	}); err != nil {
		t.Fatal(err)
	}
	m1 := n.ProcessFaces("yard", e1.ID, at, gray, w, h)
	m2 := n.ProcessFaces("door", e2.ID, at.Add(time.Second), small, w, h)
	if len(m1) != 1 || len(m2) != 1 || m1[0].PersonID == m2[0].PersonID {
		t.Fatalf("expected two unknown clusters: %+v %+v", m1, m2)
	}
	if err := n.SetExtras(config.ExtraSetting{
		People:      &on,
		Groups:      map[string][]string{"outside": {"yard", "door"}},
		Sensitivity: config.SensitivitySetting{PeopleMinSimilarity: 0.70},
	}); err != nil {
		t.Fatal(err)
	}
	rep := n.PeopleAt(at.Add(5 * time.Second))
	if rep.Cameras["yard"].Count != 1 || rep.Cameras["door"].Count != 1 {
		t.Fatalf("per-camera counts: %+v", rep.Cameras)
	}
	if g := rep.Groups["outside"]; g.Count != 1 {
		t.Fatalf("close unknown clusters should dedupe in the group at 0.70: %+v", g)
	}

	// Raising the threshold to 0.999 keeps both strangers counted separately
	// (their cosine similarity is about 0.94).
	if err := n.SetExtras(config.ExtraSetting{
		People:      &on,
		Groups:      map[string][]string{"outside": {"yard", "door"}},
		Sensitivity: config.SensitivitySetting{PeopleMinSimilarity: 0.999},
	}); err != nil {
		t.Fatal(err)
	}
	rep = n.PeopleAt(at.Add(5 * time.Second))
	if g := rep.Groups["outside"]; g.Count != 2 {
		t.Fatalf("dedupe at 0.999 should not merge distinct anchors: %+v", g)
	}
}

// Merging alike face clusters points their events at the survivor, keeping the
// best score when an event showed both, and 100% switches merging off.
func TestMergeFacesRepointsEvents(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	n := testNodeWith(t, ", settings_file: "+file)
	gray, w, h := sampleFrame(t)
	small := make([]byte, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			small[y*w+x] = gray[max(y-3, 0)*w+max(x-3, 0)]
		}
	}
	at := time.Now().Truncate(time.Second)
	set := func(people, merge float64) {
		t.Helper()
		if err := n.SetExtras(config.ExtraSetting{Sensitivity: config.SensitivitySetting{
			PeopleMinSimilarity: people, FaceMergeSimilarity: merge,
		}}); err != nil {
			t.Fatal(err)
		}
	}

	// A strict match threshold gives the two frames separate unknown clusters.
	set(0.99, 0.75)
	e1 := startTestEvent(n, "yard", "e1", at)
	e2 := startTestEvent(n, "door", "e2", at.Add(time.Second))
	m1 := n.ProcessFaces("yard", e1.ID, at, gray, w, h)
	m2 := n.ProcessFaces("door", e2.ID, at.Add(time.Second), small, w, h)
	if len(m1) != 1 || len(m2) != 1 || m1[0].PersonID == m2[0].PersonID {
		t.Fatalf("expected two unknown clusters: %+v %+v", m1, m2)
	}
	// e2 also shows the survivor, with a better score than the other cluster.
	if got := n.ProcessFaces("door", e2.ID, at.Add(2*time.Second), gray, w, h); len(got) != 1 ||
		got[0].PersonID != m1[0].PersonID || got[0].Score < 0.99 {
		t.Fatalf("survivor on e2: %+v", got)
	}
	if _, ok := n.RenameFace(m1[0].PersonID, "Alice"); !ok {
		t.Fatal("rename failed")
	}

	// A threshold of 1 switches merging off.
	set(0.99, 1)
	if got := n.MergeFaces(); got != 0 {
		t.Fatalf("merge at 1 folded %d clusters", got)
	}

	set(0.99, 0.70)
	if got := n.MergeFaces(); got != 1 {
		t.Fatalf("merged %d clusters, want 1", got)
	}
	if _, ok := n.FaceLibrary().Summary(m2[0].PersonID); ok {
		t.Fatal("merged-away cluster is still in the library")
	}
	e, _ := n.Events().Get(e2.ID)
	if len(e.Faces) != 1 || e.Faces[0].PersonID != m1[0].PersonID || e.Faces[0].Name != "Alice" ||
		!e.Faces[0].Known || e.Faces[0].Score < 0.99 {
		t.Fatalf("event faces after merge: %+v", e.Faces)
	}
	if got := n.MergeFaces(); got != 0 {
		t.Fatalf("second merge folded %d clusters", got)
	}
}

// detected() queues frames for the face worker without blocking the motion
// loop, and the faces end up on the event with an observation for the
// people counter.
func TestDetectedQueuesFaceWorkAsync(t *testing.T) {
	n := testNodeWith(t, "")
	on := true
	if err := n.SetExtras(config.ExtraSetting{
		People: &on,
		Groups: map[string][]string{"outside": {"yard"}},
	}); err != nil {
		t.Fatal(err)
	}
	gray, w, h := sampleFrame(t)
	at := time.Now().Truncate(time.Second)
	box := []motion.Box{{X1: 20, Y1: 20, X2: 300, Y2: 380}}

	start := time.Now()
	n.detected("yard", at, gray, w, h, box)
	n.detected("yard", at.Add(100*time.Millisecond), gray, w, h, box)
	if d := time.Since(start); d > time.Second {
		t.Fatalf("detected blocked for %v instead of queueing face work", d)
	}
	list := n.Events().List(event.Filter{})
	if len(list) != 1 {
		t.Fatalf("events after detected: %+v", list)
	}
	eventID := list[0].ID
	deadline := time.Now().Add(5 * time.Second)
	var facesOnEvent []event.Face
	for time.Now().Before(deadline) {
		if e, ok := n.Events().Get(eventID); ok && len(e.Faces) > 0 {
			facesOnEvent = e.Faces
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(facesOnEvent) != 1 || !strings.HasPrefix(facesOnEvent[0].PersonID, "p_") {
		t.Fatalf("async face work did not link faces: %+v", facesOnEvent)
	}
	rep := n.PeopleAt(at.Add(time.Second))
	if rep.Cameras["yard"].Count != 1 || rep.Groups["outside"].Count != 1 {
		t.Fatalf("people count after async faces: %+v", rep)
	}

	// Updated frames within two seconds are throttled; after two seconds
	// they queue again; ended events still count until the window expires.
	// The track starts on its second hit, 100 ms after the first frame.
	if n.faceDue(eventID, at.Add(time.Second)) {
		t.Fatal("updated event queued faces within two seconds")
	}
	if !n.faceDue(eventID, at.Add(2100*time.Millisecond)) {
		t.Fatal("updated event did not queue faces after two seconds")
	}
	n.faceForget(eventID)
}

// Enrolling from an image and recognizing the same face later matches the
// known person; the library survives a node restart through faces.json next
// to the settings file.
func TestFacesPersistAcrossNodes(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "settings.yml")
	n := testNodeWith(t, ", settings_file: "+file)
	gray, w, h := sampleFrame(t)
	at := time.Now().Truncate(time.Second)
	box := faces.DetectGray(gray, w, h, 0)[0].Box
	emb := faces.EmbedGray(gray, w, h, box)
	thumb := faces.ThumbnailGray(gray, w, h, box, faces.ThumbnailSize)
	alice := n.EnrollFace("Alice", emb, thumb, at)
	e1 := startTestEvent(n, "yard", "e1", at)
	m := n.ProcessFaces("yard", e1.ID, at.Add(time.Second), gray, w, h)
	if len(m) != 1 || m[0].PersonID != alice.ID || !m[0].Known || m[0].Name != "Alice" {
		t.Fatalf("enrolled match: %+v (alice %+v)", m, alice)
	}
	if _, err := os.Stat(filepath.Join(dir, "faces.json")); err != nil {
		t.Fatalf("faces.json was not written: %v", err)
	}

	// A fresh node with the same settings file loads the library.
	n2 := testNodeWith(t, ", settings_file: "+file)
	list := n2.FaceLibrary().List()
	if len(list) != 1 || list[0].ID != alice.ID || list[0].Name != "Alice" || !list[0].Known ||
		list[0].EventCount != 1 || list[0].ThumbnailURL == "" {
		t.Fatalf("library after restart: %+v", list)
	}
	if th, ok := n2.FaceLibrary().Thumbnail(alice.ID); !ok || len(th) == 0 {
		t.Fatal("thumbnail after restart missing")
	}
	e2 := startTestEvent(n2, "door", "e2", at.Add(5*time.Second))
	m = n2.ProcessFaces("door", e2.ID, at.Add(5*time.Second), gray, w, h)
	if len(m) != 1 || m[0].PersonID != alice.ID || !m[0].Known || m[0].Name != "Alice" {
		t.Fatalf("match after restart: %+v", m)
	}
}
