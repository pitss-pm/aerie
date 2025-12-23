package placement

import (
	"fmt"
	"math/rand"
	"testing"
)

func cams(n int) []Camera {
	out := make([]Camera, n)
	for i := range out {
		out[i] = Camera{Name: fmt.Sprintf("cam-%02d", i)}
	}
	return out
}

func nodes(ids ...string) []Node {
	out := make([]Node, len(ids))
	for i, id := range ids {
		out[i] = Node{ID: id, Weight: 1, HasFFmpeg: true}
	}
	return out
}

func loads(a map[string]string) map[string]int {
	l := map[string]int{}
	for _, n := range a {
		l[n]++
	}
	return l
}

func TestDeterministicRegardlessOfOrder(t *testing.T) {
	c := cams(20)
	n := nodes("a", "b", "c", "d")
	first := Assign(c, n)
	rng := rand.New(rand.NewSource(1))
	for i := 0; i < 20; i++ {
		rng.Shuffle(len(c), func(i, j int) { c[i], c[j] = c[j], c[i] })
		rng.Shuffle(len(n), func(i, j int) { n[i], n[j] = n[j], n[i] })
		got := Assign(c, n)
		for k, v := range first {
			if got[k] != v {
				t.Fatalf("assignment changed with input order: %s %s vs %s", k, v, got[k])
			}
		}
	}
}

func TestBalanced(t *testing.T) {
	a := Assign(cams(40), nodes("a", "b", "c", "d"))
	if len(a) != 40 {
		t.Fatalf("assigned %d", len(a))
	}
	for id, l := range loads(a) {
		// Fair share is 10, bound is 12.5.
		if l > 12 || l < 6 {
			t.Errorf("node %s has %d cameras: %v", id, l, loads(a))
		}
	}
}

func TestWeights(t *testing.T) {
	n := nodes("big", "small")
	n[0].Weight = 3
	l := loads(Assign(cams(40), n))
	if l["big"] < 26 || l["small"] > 14 {
		t.Fatalf("weights not respected: %v", l)
	}
}

func TestFailoverMovesOnlyDeadNodesCameras(t *testing.T) {
	c := cams(40)
	before := Assign(c, nodes("a", "b", "c", "d"))
	after := Assign(c, nodes("a", "b", "c"))
	moved := 0
	for cam, n := range before {
		if after[cam] == "" {
			t.Fatalf("camera %s unassigned after failover", cam)
		}
		if after[cam] == "d" {
			t.Fatalf("camera %s still on dead node", cam)
		}
		if n != "d" && after[cam] != n {
			moved++
		}
	}
	// Only d's cameras must move; allow a little churn from the new bounds.
	if moved > 4 {
		t.Fatalf("%d cameras of surviving nodes moved", moved)
	}
	for id, l := range loads(after) {
		if l > 17 {
			t.Errorf("node %s overloaded after failover: %d", id, l)
		}
	}
}

func TestJoinTakesFairShare(t *testing.T) {
	c := cams(30)
	before := Assign(c, nodes("a", "b"))
	after := Assign(c, nodes("a", "b", "c"))
	sideways := 0
	for cam, n := range before {
		if after[cam] != n && after[cam] != "c" {
			sideways++
		}
	}
	// Moves between old nodes only come from the tighter bounds.
	if sideways > 2 {
		t.Errorf("%d cameras moved between surviving nodes", sideways)
	}
	if l := loads(after)["c"]; l < 7 || l > 12 {
		t.Fatalf("new node took %d cameras", l)
	}
}

func TestConstraints(t *testing.T) {
	n := nodes("phone", "server")
	n[0].HasFFmpeg = false
	n[1].Labels = []string{"garage-vlan"}
	c := []Camera{
		{Name: "mjpeg", NeedsFFmpeg: true},
		{Name: "garage", Labels: []string{"garage-vlan"}},
		{Name: "nowhere", Labels: []string{"missing"}},
	}
	a := Assign(c, n)
	if a["mjpeg"] != "server" || a["garage"] != "server" {
		t.Fatalf("constraints ignored: %v", a)
	}
	if _, ok := a["nowhere"]; ok {
		t.Fatal("camera without eligible node was assigned")
	}
}

func TestMaxCameras(t *testing.T) {
	n := nodes("a", "b")
	n[0].MaxCameras = 2
	l := loads(Assign(cams(10), n))
	if l["a"] > 2 || l["b"] != 10-l["a"] {
		t.Fatalf("max cameras ignored: %v", l)
	}
}

func TestDrainingNode(t *testing.T) {
	n := nodes("a", "b")
	n[1].Draining = true
	l := loads(Assign(cams(10), n))
	if l["b"] != 0 {
		t.Fatalf("draining node got cameras: %v", l)
	}
	// If the draining node is the only one left it still records.
	l = loads(Assign(cams(3), n[1:]))
	if l["b"] != 3 {
		t.Fatalf("sole draining node should take cameras: %v", l)
	}
}

func TestCosts(t *testing.T) {
	c := cams(8)
	c[0].Cost = 4 // a 4K camera
	a := Assign(c, nodes("a", "b", "c"))
	l := map[string]float64{}
	for _, cam := range c {
		l[a[cam.Name]] += cam.Cost
	}
	for id, v := range l {
		if v > 5.01 {
			t.Errorf("node %s cost %.1f", id, v)
		}
	}
}
