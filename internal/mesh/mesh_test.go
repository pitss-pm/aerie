package mesh

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"testing"
	"time"

	"aerie/internal/config"
)

func freePort(t *testing.T) int {
	c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	return c.LocalAddr().(*net.UDPAddr).Port
}

func testCfg(port int, secret string, peers ...string) config.MeshConfig {
	return config.MeshConfig{
		Enabled: true, Secret: secret, Bind: fmt.Sprintf("127.0.0.1:%d", port), Peers: peers,
		HeartbeatInterval: config.Duration(50 * time.Millisecond), FailureTimeout: config.Duration(300 * time.Millisecond),
		JoinGrace: config.Duration(100 * time.Millisecond),
	}
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func ids(ms []Member) string {
	s := ""
	for _, m := range ms {
		s += m.ID + ","
	}
	return s
}

func TestMembershipAndFailure(t *testing.T) {
	const secret = "0123456789abcdef-secret"
	p := []int{freePort(t), freePort(t), freePort(t)}
	addr := func(i int) string { return fmt.Sprintf("127.0.0.1:%d", p[i]) }
	ctxs := make([]context.CancelFunc, 3)
	meshes := make([]*Mesh, 3)
	for i := 0; i < 3; i++ {
		id := fmt.Sprintf("n%d", i)
		// Node i only knows node 0 statically; the rest is learned by gossip.
		var peers []string
		if i != 0 {
			peers = []string{addr(0)}
		}
		m := New(testCfg(p[i], secret, peers...), func() Advert { return Advert{ID: id, Weight: 1} }, nil)
		ctx, cancel := context.WithCancel(context.Background())
		ctxs[i] = cancel
		if err := m.Start(ctx); err != nil {
			t.Fatal(err)
		}
		meshes[i] = m
	}
	defer func() {
		for _, c := range ctxs {
			c()
		}
	}()
	for i, m := range meshes {
		waitFor(t, fmt.Sprintf("node %d to see everyone", i), func() bool { return ids(m.Eligible()) == "n0,n1,n2," })
	}
	// n1 and n2 never had each other's address: they found it through n0.
	ctxs[2]()
	for i := 0; i < 2; i++ {
		waitFor(t, "failure detection", func() bool { return ids(meshes[i].Members()) == "n0,n1," })
	}
}

func TestRejectsWrongSecretAndReplays(t *testing.T) {
	m := New(testCfg(freePort(t), "the-right-secret-123"), func() Advert { return Advert{ID: "me"} }, nil)
	m.conn, _ = net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	defer m.conn.Close()
	from := &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 9}
	now := time.Now()
	pkt := func(k Keys, seq uint64) []byte {
		body, _ := json.Marshal(Advert{ID: "x", Incarnation: 1, Seq: seq, Time: now.UnixMilli()})
		b, _ := json.Marshal(envelope{Body: body, MAC: k.Sign(body)})
		return b
	}
	m.handle(pkt(DeriveKeys("an-attackers-secret"), 1), from, now)
	if len(m.members) != 0 {
		t.Fatal("accepted a heartbeat signed with another secret")
	}
	good := pkt(m.keys, 5)
	m.handle(good, from, now)
	if len(m.members) != 1 {
		t.Fatal("rejected a valid heartbeat")
	}
	before := m.Stats().Rejected
	m.handle(good, from, now) // replay
	m.handle(pkt(m.keys, 4), from, now)
	if m.Stats().Rejected != before+2 {
		t.Fatal("accepted a replayed heartbeat")
	}
	// Stale timestamps are rejected even with a valid signature.
	body, _ := json.Marshal(Advert{ID: "y", Incarnation: 1, Seq: 1, Time: now.Add(-10 * time.Minute).UnixMilli()})
	b, _ := json.Marshal(envelope{Body: body, MAC: m.keys.Sign(body)})
	m.handle(b, from, now)
	if _, ok := m.members["y"]; ok {
		t.Fatal("accepted a stale heartbeat")
	}
}

func TestSealOpen(t *testing.T) {
	k := DeriveKeys("secret-secret-secret")
	s, err := k.Seal([]byte("pool: yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if p, err := k.Open(s); err != nil || string(p) != "pool: yaml" {
		t.Fatalf("open: %v %q", err, p)
	}
	if _, err := DeriveKeys("other-secret-other").Open(s); err == nil {
		t.Fatal("opened with the wrong key")
	}
}
