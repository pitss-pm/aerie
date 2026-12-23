package node

import (
	"context"
	"log/slog"
	"reflect"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/mesh"
)

// overviewCamera finds one camera in an Overview.
func overviewCamera(o Overview, name string) *OverviewCamera {
	for i := range o.Cameras {
		if o.Cameras[i].Name == name {
			return &o.Cameras[i]
		}
	}
	return nil
}

// The overview carries the camera groups of the extras settings and how many
// people this node sees on each camera.
func TestOverviewGroupsAndPersons(t *testing.T) {
	n := testNode(t)
	groups := map[string][]string{"Outside": {"yard"}}
	if err := n.SetExtras(config.ExtraSetting{Groups: groups}); err != nil {
		t.Fatal(err)
	}
	box := detect.Box{X1: 10, Y1: 10, X2: 60, Y2: 100}
	feedDetections(n, "yard", time.Now(), 2, detect.Detection{Label: "person", Score: 0.9, Box: box})
	n.rates.mu.Lock()
	n.rates.cameras = map[string]int64{"yard": 1234}
	n.rates.mu.Unlock()

	o := n.Overview()
	if !reflect.DeepEqual(o.Groups, groups) {
		t.Fatalf("groups = %v; want %v", o.Groups, groups)
	}
	cam := overviewCamera(o, "yard")
	if cam == nil || cam.Persons != 1 {
		t.Fatalf("yard persons = %+v; want 1", cam)
	}
}

// waitForMembers waits until a mesh has heard from count members (including
// itself).
func waitForMembers(t *testing.T, m *mesh.Mesh, count int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for len(m.Members()) < count {
		if time.Now().After(deadline) {
			t.Fatalf("the mesh did not reach %d members", count)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// A camera's people count is shared across the mesh, and the highest count of
// the nodes recording it wins.
func TestOverviewPersonsFromAnotherNode(t *testing.T) {
	cfg, err := config.Parse([]byte(`node: {id: lab}
mesh: {enabled: true, secret: "0123456789abcdef-secret", bind: "127.0.0.1:0", multicast: "off", heartbeat_interval: 20ms, failure_timeout: 2s, join_grace: 10ms}
pool: {cameras: {yard: {url: "rtsp://x/1"}}}
`))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := n.mesh.Start(ctx); err != nil {
		t.Fatal(err)
	}

	peerCfg := config.MeshConfig{
		Enabled: true, Secret: cfg.Mesh.Secret, Bind: "127.0.0.1:0",
		Peers:             []string{n.mesh.LocalAddr().String()},
		HeartbeatInterval: config.Duration(20 * time.Millisecond),
		FailureTimeout:    config.Duration(2 * time.Second),
		JoinGrace:         config.Duration(10 * time.Millisecond),
	}
	peer := mesh.New(peerCfg, func() mesh.Advert {
		return mesh.Advert{ID: "phone", Load: &mesh.Load{Persons: map[string]int{"yard": 2}}}
	}, slog.New(slog.DiscardHandler))
	if err := peer.Start(ctx); err != nil {
		t.Fatal(err)
	}
	waitForMembers(t, n.mesh, 2)

	o := n.Overview()
	if cam := overviewCamera(o, "yard"); cam == nil || cam.Persons != 2 {
		t.Fatalf("another node's count not shown: %+v", cam)
	}

	// This node sees three people, so its count wins over the peer's two.
	now := time.Now()
	box := func(x int) detect.Box { return detect.Box{X1: x, Y1: 10, X2: x + 40, Y2: 90} }
	tr := n.trackerFor("yard")
	n.trackMu.Lock()
	for i := range 2 {
		tr.Update(now.Add(time.Duration(i)*time.Millisecond), []detect.Detection{
			{Label: "person", Score: 0.9, Box: box(10)},
			{Label: "person", Score: 0.9, Box: box(110)},
			{Label: "person", Score: 0.9, Box: box(210)},
		})
	}
	n.trackMu.Unlock()
	n.rates.mu.Lock()
	n.rates.cameras = map[string]int64{"yard": 1}
	n.rates.mu.Unlock()

	if cam := overviewCamera(n.Overview(), "yard"); cam == nil || cam.Persons != 3 {
		t.Fatalf("the highest count did not win: %+v", cam)
	}
}
