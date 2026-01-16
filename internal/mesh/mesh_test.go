package mesh

import (
	"context"
	"encoding/json"
	"fmt"
	"golang.org/x/net/ipv4"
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
	m.handle(pkt(DeriveKeys("an-attackers-secret"), 1), from, -1, now)
	if len(m.members) != 0 {
		t.Fatal("accepted a heartbeat signed with another secret")
	}
	good := pkt(m.keys, 5)
	m.handle(good, from, -1, now)
	if len(m.members) != 1 {
		t.Fatal("rejected a valid heartbeat")
	}
	before := m.Stats().Rejected
	m.handle(good, from, -1, now) // replay
	m.handle(pkt(m.keys, 4), from, -1, now)
	if m.Stats().Rejected != before+2 {
		t.Fatal("accepted a replayed heartbeat")
	}
	// Stale timestamps are rejected even with a valid signature.
	body, _ := json.Marshal(Advert{ID: "y", Incarnation: 1, Seq: 1, Time: now.Add(-10 * time.Minute).UnixMilli()})
	b, _ := json.Marshal(envelope{Body: body, MAC: m.keys.Sign(body)})
	m.handle(b, from, -1, now)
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

func TestMeasure(t *testing.T) {
	m := &Mesh{seq: 10}
	at := time.Now()
	for i := uint64(1); i <= 10; i++ {
		m.sent[i] = at.Add(time.Duration(i) * time.Second)
	}
	mem := &Member{}
	hear := func(seq uint64, l Link, now time.Time) {
		a := Advert{Seq: seq, Links: map[string]Link{"me": l}}
		m.measure(mem, a, "me", now)
		mem.Advert = a
	}
	// It heard our number 9 and answered 400 ms later; 3 ms were on the way.
	hear(1, Link{Seq: 9, Held: 400_000}, m.sent[9].Add(403*time.Millisecond))
	if mem.rtt < 2.9 || mem.rtt > 3.1 {
		t.Errorf("round trip %v", mem.rtt)
	}
	before := mem.rtt
	hear(2, Link{Seq: 99, Held: 1}, at)        // from before we restarted
	hear(5, Link{Seq: 9, Held: 9_000_000}, at) // nonsense
	m.members = map[string]*Member{"it": mem}
	if l := m.linksLocked(at)["it"]; mem.rtt != before || l.Loss != 0.4 || l.Seq != 5 {
		t.Errorf("%+v", l)
	}
	for i := uint64(6); i < 80; i++ {
		hear(i, Link{}, at)
	}
	if l := m.linksLocked(at)["it"]; l.Loss != 0 {
		t.Errorf("loss is not forgotten: %v", l.Loss)
	}
}

func TestHops(t *testing.T) {
	uni, multi := net.ParseIP("192.168.1.2"), net.ParseIP("239.255.77.77")
	for want, cm := range map[int]*ipv4.ControlMessage{2: {TTL: 62, Dst: uni}, 0: {TTL: 1, Dst: multi}, -1: {TTL: 128, Dst: uni}} {
		if got := hopsOf(cm); got != want {
			t.Errorf("%+v: %d, want %d", cm, got, want)
		}
	}
	if hopsOf(nil) != -1 {
		t.Error("hops out of nothing")
	}
}
