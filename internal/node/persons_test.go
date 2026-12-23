package node

import (
	"testing"
	"time"

	"aerie/internal/detect"
)

// feedDetections sends the same boxes through the camera's tracker count
// times, one second apart, as analysed pictures would.
func feedDetections(n *Node, camera string, at time.Time, count int, dets ...detect.Detection) {
	tr := n.trackerFor(camera)
	for i := range count {
		tr.Update(at.Add(time.Duration(i)*time.Second), dets)
	}
}

// persons counts only people, only once the tracker is sure of them, and only
// while they were seen recently.
func TestPersonsCountsFreshTrackedPeople(t *testing.T) {
	n := testNode(t)
	at := time.Unix(1000, 0)
	box := detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100}
	person := detect.Detection{Label: "person", Score: 0.9, Box: box}

	feedDetections(n, "yard", at, 1, person)
	if got := n.persons("yard", at); got != 0 {
		t.Fatalf("one hit already counted: %d", got)
	}
	feedDetections(n, "yard", at.Add(time.Second), 1, person)
	if got := n.persons("yard", at.Add(time.Second)); got != 1 {
		t.Fatalf("a tracked person was not counted: %d", got)
	}

	// Another kind of object is not a person.
	car := detect.Detection{Label: "car", Score: 0.9, Box: detect.Box{X1: 200, Y1: 10, X2: 260, Y2: 100}}
	feedDetections(n, "yard", at.Add(2*time.Second), 2, car)
	if got := n.persons("yard", at.Add(3*time.Second)); got != 1 {
		t.Fatalf("a car was counted as a person: %d", got)
	}

	// The count is kept for personsSeen after the last sighting, then drops.
	if got := n.persons("yard", at.Add(time.Second+personsSeen-time.Millisecond)); got != 1 {
		t.Fatalf("person dropped just before the limit: %d", got)
	}
	if got := n.persons("yard", at.Add(time.Second+personsSeen)); got != 0 {
		t.Fatalf("stale person still counted: %d", got)
	}

	// A camera without a tracker has nobody in view.
	if got := n.persons("door", at); got != 0 {
		t.Fatalf("unknown camera counted %d", got)
	}
}

func TestPersonsCountsEachPersonAndNeedsTheDetectorThreshold(t *testing.T) {
	n := testNode(t)
	n.cfg.Node.Detector.Threshold = 0.7
	at := time.Unix(2000, 0)
	first := detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100}
	second := detect.Box{X1: 200, Y1: 10, X2: 250, Y2: 100}

	// Two people are two tracks.
	two := []detect.Detection{
		{Label: "person", Score: 0.9, Box: first},
		{Label: "person", Score: 0.9, Box: second},
	}
	feedDetections(n, "yard", at, 2, two...)
	if got := n.persons("yard", at.Add(time.Second)); got != 2 {
		t.Fatalf("two people counted as %d", got)
	}

	// Below the detector threshold a track does not count.
	feedDetections(n, "door", at, 2, detect.Detection{Label: "person", Score: 0.5, Box: first})
	if got := n.persons("door", at.Add(time.Second)); got != 0 {
		t.Fatalf("a low-score person counted: %d", got)
	}

	// Exactly the threshold does count.
	feedDetections(n, "shed", at, 2, detect.Detection{Label: "person", Score: 0.7, Box: first})
	if got := n.persons("shed", at.Add(time.Second)); got != 1 {
		t.Fatalf("a person at the threshold was not counted: %d", got)
	}
}
