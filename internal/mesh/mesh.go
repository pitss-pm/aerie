// Package mesh lets nodes on a LAN find each other and agree, without any
// server or leader, on who is alive.
//
// Every node sends a signed heartbeat every heartbeat_interval to a
// multicast group and, by unicast, to its static peers and to every peer it
// has heard of. A node that stays silent for failure_timeout is dead. Each
// node then places cameras with the same deterministic function over the
// same set of live nodes (see package placement), so the mesh converges on
// one assignment within about one failure_timeout of any change.
package mesh

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"math/bits"
	"net"
	"sort"
	"strconv"
	"sync"
	"time"

	"golang.org/x/net/ipv4"

	"aerie/internal/config"
	"aerie/internal/sysload"
	"aerie/internal/upload"
)

// startTTL is the time to live that unicast heartbeats leave with.
const startTTL = 64

// hopsOf is the number of routers a packet passed, -1 if unknown.
func hopsOf(cm *ipv4.ControlMessage) int {
	switch {
	case cm == nil || cm.TTL == 0:
		return -1
	case cm.Dst != nil && cm.Dst.IsMulticast():
		return 0 // sent with a TTL of 1, so it never crosses a router
	case cm.TTL > startTTL:
		return -1
	}
	return startTTL - cm.TTL
}

// maxClockSkew bounds how far a heartbeat's timestamp may be from ours.
const maxClockSkew = 60 * time.Second

// Advert is what a node says about itself in every heartbeat.
type Advert struct {
	ID          string   `json:"id"`
	Incarnation int64    `json:"inc"`
	Seq         uint64   `json:"seq"`
	Time        int64    `json:"ts"`
	APIPort     int      `json:"api_port,omitempty"`
	APIAddr     string   `json:"api_addr,omitempty"`
	Weight      float64  `json:"weight"`
	Labels      []string `json:"labels,omitempty"`
	MaxCameras  int      `json:"max_cameras,omitempty"`
	FFmpeg      bool     `json:"ffmpeg"`
	Draining    bool     `json:"draining,omitempty"`
	MemBudget   int64    `json:"mem_budget"`
	Active      []string `json:"active,omitempty"`
	PoolVersion int64    `json:"pool_version"`
	PoolHash    string   `json:"pool_hash"`
	// Peers are UDP addresses of other nodes, so that nodes on networks
	// without multicast still learn about everyone.
	Peers []string `json:"peers,omitempty"`
	// Links is how well this node hears the others, by their ID.
	Links map[string]Link `json:"links,omitempty"`
	Load  *Load           `json:"load,omitempty"`
	// Platform is the operating system, such as android.
	Platform string `json:"platform,omitempty"`
	// Battery is nil on devices without one.
	Battery *Battery `json:"battery,omitempty"`
}

// Battery of a phone or tablet.
type Battery struct {
	Level    int  `json:"level"` // percent
	Charging bool `json:"charging"`
}

// Link is one direction of a connection: what a node measured about another.
type Link struct {
	// RTT is the smoothed round trip in milliseconds, 0 until known.
	RTT float64 `json:"rtt"`
	// Loss is the share of the last heartbeats that never arrived.
	Loss float64 `json:"loss"`
	// Hops is the number of routers in between, -1 if not known.
	Hops int `json:"hops"`
	// Seq is the last heartbeat heard and Held how many microseconds ago
	// that was; the other side works out the round trip from them.
	Seq  uint64 `json:"seq"`
	Held int64  `json:"held"`
}

// Load is how busy a node is. Rates are in bytes per second.
type Load struct {
	sysload.Load
	MemUsed int64 `json:"mem_used"` // video held in memory
	// Pressure means the system is short of memory.
	Pressure bool  `json:"pressure"`
	Upload   int64 `json:"upload"` // sent to storage
	// Received and Sent are what Aerie took from cameras and gave to storage
	// since it started.
	Received int64 `json:"received"`
	Sent     int64 `json:"sent"`
	// DiskTotal and DiskFree are the system's disk.
	DiskTotal int64 `json:"disk_total"`
	DiskFree  int64 `json:"disk_free"`
	// Clients are open connections to the API and web UI, Viewers the live
	// streams being watched.
	Clients int64 `json:"clients"`
	Viewers int64 `json:"viewers"`
	// Cameras is what arrives from each camera.
	Cameras map[string]int64 `json:"cameras,omitempty"`
	// Motion lists the cameras on which something moves.
	Motion []string `json:"motion,omitempty"`
	// Persons is how many people are in view, by camera, where there are any.
	Persons map[string]int `json:"persons,omitempty"`
	// Known tags the identified people among them.
	Known map[string][]string `json:"known,omitempty"`
	// Buffers is what each camera holds in memory.
	Buffers map[string]Buffer `json:"buffers,omitempty"`
	// UploadQueues is what each camera still has to upload.
	UploadQueues []upload.Queue `json:"upload_queues,omitempty"`
	// UploadActive lists the uploads being sent right now.
	UploadActive []upload.Active `json:"upload_active,omitempty"`
	// UploadLog holds the latest attempts, shortened to fit a heartbeat.
	UploadLog []upload.Event `json:"upload_log,omitempty"`
}

// Buffer is a camera's memory use, as shared with the mesh.
type Buffer struct {
	Segments        int   `json:"segments"`
	Bytes           int64 `json:"bytes"`
	Pending         int64 `json:"pending"`
	PendingSegments int   `json:"pending_segments"`
}

// Member is a node as seen from here.
type Member struct {
	Advert
	Addr      string    `json:"addr"`
	FirstSeen time.Time `json:"first_seen"`
	LastSeen  time.Time `json:"last_seen"`

	rtt   float64
	hops  int    // routers in between, -1 until known
	heard uint64 // one bit for each of the last heartbeats, newest lowest
	span  int    // how many of those bits count
	Self  bool   `json:"self,omitempty"`
}

// APIURL is where the member serves its API.
func (m Member) APIURL() string {
	if m.APIAddr != "" {
		return "http://" + m.APIAddr
	}
	host, _, err := net.SplitHostPort(m.Addr)
	if err != nil || m.APIPort == 0 {
		return ""
	}
	return "http://" + net.JoinHostPort(host, strconv.Itoa(m.APIPort))
}

type envelope struct {
	Body json.RawMessage `json:"b"`
	MAC  []byte          `json:"m"`
}

type seqKey struct {
	inc int64
	seq uint64
	at  time.Time
}

// Mesh tracks the live members.
type Mesh struct {
	cfg  config.MeshConfig
	keys Keys
	self func() Advert
	log  *slog.Logger

	conn    *net.UDPConn
	pc      *ipv4.PacketConn
	group   *net.UDPAddr
	started time.Time
	inc     int64

	mu      sync.Mutex
	seq     uint64
	sent    [256]time.Time // when the last heartbeats left, by sequence
	members map[string]*Member
	last    map[string]seqKey
	peers   map[string]time.Time // learned unicast addresses, last heard
	static  []string
	changed chan struct{}
	stats   Stats
}

// Stats counts heartbeats.
type Stats struct {
	Sent     int64 `json:"sent"`
	Received int64 `json:"received"`
	Rejected int64 `json:"rejected"`
}

// New makes a mesh; self is called for every heartbeat to describe this
// node's current state.
func New(cfg config.MeshConfig, self func() Advert, log *slog.Logger) *Mesh {
	return &Mesh{
		cfg: cfg, keys: DeriveKeys(cfg.Secret), self: self, log: log,
		members: map[string]*Member{}, last: map[string]seqKey{}, peers: map[string]time.Time{},
		static: cfg.Peers, changed: make(chan struct{}, 1), inc: time.Now().UnixNano(),
	}
}

// Keys returns the derived keys (for pool transfer).
func (m *Mesh) Keys() Keys { return m.keys }

// Changed is signalled when membership or a member's state changes.
func (m *Mesh) Changed() <-chan struct{} { return m.changed }

func (m *Mesh) notify() {
	select {
	case m.changed <- struct{}{}:
	default:
	}
}

// LocalAddr is the bound UDP address.
func (m *Mesh) LocalAddr() net.Addr { return m.conn.LocalAddr() }

// Start binds the socket and runs the mesh until ctx ends.
func (m *Mesh) Start(ctx context.Context) error {
	laddr, err := net.ResolveUDPAddr("udp4", m.cfg.Bind)
	if err != nil {
		return fmt.Errorf("mesh.bind: %w", err)
	}
	conn, err := net.ListenUDP("udp4", laddr)
	if err != nil {
		return fmt.Errorf("mesh: listen %s: %w", m.cfg.Bind, err)
	}
	m.conn = conn
	m.pc = ipv4.NewPacketConn(conn)
	// A known starting value lets the receiver count the routers. Systems
	// without control messages just do not report hops.
	m.pc.SetTTL(startTTL)
	m.pc.SetControlMessage(ipv4.FlagTTL|ipv4.FlagDst, true)
	if m.cfg.Multicast != "" {
		if err := m.joinMulticast(); err != nil {
			// Unicast still works through static and gossiped peers.
			m.log.Warn("mesh: multicast unavailable, using unicast peers only", "err", err)
			m.group = nil
		}
	}
	m.started = time.Now()
	go m.recvLoop(ctx)
	go m.sendLoop(ctx)
	go func() {
		<-ctx.Done()
		conn.Close()
	}()
	return nil
}

func (m *Mesh) joinMulticast() error {
	g, err := net.ResolveUDPAddr("udp4", m.cfg.Multicast)
	if err != nil {
		return err
	}
	var ifaces []*net.Interface
	if m.cfg.Interface != "" {
		ifi, err := net.InterfaceByName(m.cfg.Interface)
		if err != nil {
			return err
		}
		ifaces = append(ifaces, ifi)
	} else {
		// On Android 11+ listing interfaces can fail (netlink is
		// restricted); joining on the default interface still works there.
		all, _ := net.Interfaces()
		for i := range all {
			f := all[i].Flags
			if f&net.FlagUp != 0 && f&net.FlagMulticast != 0 && f&net.FlagLoopback == 0 {
				ifaces = append(ifaces, &all[i])
			}
		}
	}
	joined := 0
	for _, ifi := range ifaces {
		if err := m.pc.JoinGroup(ifi, &net.UDPAddr{IP: g.IP}); err == nil {
			joined++
		}
	}
	if joined == 0 && m.cfg.Interface == "" {
		if err := m.pc.JoinGroup(nil, &net.UDPAddr{IP: g.IP}); err == nil {
			joined++
		}
	}
	if joined == 0 {
		return errors.New("could not join the multicast group on any interface")
	}
	if len(ifaces) == 1 {
		m.pc.SetMulticastInterface(ifaces[0])
	}
	m.pc.SetMulticastTTL(1)
	m.pc.SetMulticastLoopback(true)
	m.group = g
	return nil
}

func (m *Mesh) sendLoop(ctx context.Context) {
	t := time.NewTicker(m.cfg.HeartbeatInterval.D())
	defer t.Stop()
	m.sendHeartbeat()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			m.sendHeartbeat()
			m.reap(time.Now())
		}
	}
}

func (m *Mesh) sendHeartbeat() {
	a := m.self()
	m.mu.Lock()
	m.seq++
	now := time.Now()
	a.Incarnation, a.Seq, a.Time = m.inc, m.seq, now.UnixMilli()
	a.Links = m.linksLocked(now)
	m.sent[m.seq%uint64(len(m.sent))] = now
	targets := map[string]bool{}
	for addr := range m.peers {
		targets[addr] = true
		a.Peers = append(a.Peers, addr)
	}
	m.mu.Unlock()
	sort.Strings(a.Peers)
	for _, p := range m.static {
		targets[p] = true
	}
	body, err := json.Marshal(a)
	if err != nil {
		return
	}
	pkt, _ := json.Marshal(envelope{Body: body, MAC: m.keys.Sign(body)})
	if m.group != nil {
		m.conn.WriteToUDP(pkt, m.group)
	}
	self := m.conn.LocalAddr().String()
	for t := range targets {
		if t == self {
			continue
		}
		if ua, err := net.ResolveUDPAddr("udp4", t); err == nil {
			m.conn.WriteToUDP(pkt, ua)
		}
	}
	m.mu.Lock()
	m.stats.Sent++
	m.mu.Unlock()
}

func (m *Mesh) linksLocked(now time.Time) map[string]Link {
	links := map[string]Link{}
	for id, mem := range m.members {
		lost := mem.span - bits.OnesCount64(mem.heard)
		links[id] = Link{RTT: math.Round(mem.rtt*1000) / 1000, Loss: float64(lost) / float64(max(mem.span, 1)),
			Hops: mem.hops, Seq: mem.Seq, Held: now.Sub(mem.LastSeen).Microseconds()}
	}
	return links
}

// measure updates what we know about the link to mem from its heartbeat.
func (m *Mesh) measure(mem *Member, a Advert, selfID string, now time.Time) {
	if step := a.Seq - mem.Seq; mem.span == 0 || step >= 64 {
		mem.heard, mem.span = 1, 1
	} else {
		mem.heard = mem.heard<<step | 1
		mem.span = min(mem.span+int(step), 64)
		if mem.span < 64 {
			mem.heard &= 1<<mem.span - 1
		}
	}
	// Only echoes of a recent heartbeat of this run mean anything.
	l, ok := a.Links[selfID]
	if !ok || l.Seq == 0 || l.Seq > m.seq || m.seq-l.Seq >= uint64(len(m.sent)) || l.Held < 0 {
		return
	}
	rtt := float64((now.Sub(m.sent[l.Seq%uint64(len(m.sent))]) - time.Duration(l.Held)*time.Microsecond).Microseconds()) / 1000
	switch {
	case rtt < 0 || rtt > 10_000:
	case mem.rtt == 0:
		mem.rtt = max(rtt, 0.001)
	default:
		mem.rtt = mem.rtt*0.8 + rtt*0.2
	}
}

func (m *Mesh) recvLoop(ctx context.Context) {
	buf := make([]byte, 64<<10)
	for {
		n, cm, src, err := m.pc.ReadFrom(buf)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			continue
		}
		from, ok := src.(*net.UDPAddr)
		if !ok {
			continue
		}
		m.handle(buf[:n], from, hopsOf(cm), time.Now())
	}
}

func (m *Mesh) handle(pkt []byte, from *net.UDPAddr, hops int, now time.Time) {
	var env envelope
	if json.Unmarshal(pkt, &env) != nil || !m.keys.Verify(env.Body, env.MAC) {
		m.reject()
		return
	}
	var a Advert
	if json.Unmarshal(env.Body, &a) != nil || a.ID == "" {
		m.reject()
		return
	}
	selfID := m.self().ID
	if a.ID == selfID {
		if a.Incarnation != m.inc && m.log != nil {
			m.log.Error("mesh: another node uses this node's id", "id", a.ID, "addr", from.String())
		}
		return
	}
	if d := now.Sub(time.UnixMilli(a.Time)); d > maxClockSkew || d < -maxClockSkew {
		m.reject()
		if m.log != nil {
			m.log.Warn("mesh: heartbeat clock skew too large; check the clocks", "node", a.ID, "skew", d)
		}
		return
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	m.stats.Received++
	prev, known := m.last[a.ID]
	mem, alive := m.members[a.ID]
	if known {
		fresh := a.Incarnation > prev.inc || (a.Incarnation == prev.inc && a.Seq > prev.seq) ||
			(a.Incarnation < prev.inc && !alive) // restarted with a clock that went back
		if !fresh {
			m.stats.Rejected++
			return
		}
	}
	m.last[a.ID] = seqKey{inc: a.Incarnation, seq: a.Seq, at: now}
	addr := from.String()
	m.peers[addr] = now
	for _, p := range a.Peers {
		if _, ok := m.peers[p]; !ok && p != m.conn.LocalAddr().String() {
			m.peers[p] = now
		}
	}
	changed := false
	if !alive || mem.Incarnation != a.Incarnation {
		mem = &Member{FirstSeen: now, hops: -1}
		m.members[a.ID] = mem
		changed = true
		if m.log != nil {
			m.log.Info("mesh: node joined", "node", a.ID, "addr", addr)
		}
	} else if !sameState(mem.Advert, a) {
		changed = true
	}
	m.measure(mem, a, selfID, now)
	if hops >= 0 {
		mem.hops = hops
	}
	mem.Advert = a
	mem.Addr = addr
	mem.LastSeen = now
	if changed {
		m.notify()
	}
}

func (m *Mesh) reject() {
	m.mu.Lock()
	m.stats.Rejected++
	m.mu.Unlock()
}

func sameState(a, b Advert) bool {
	if a.Weight != b.Weight || a.Draining != b.Draining || a.MaxCameras != b.MaxCameras || a.FFmpeg != b.FFmpeg ||
		a.PoolVersion != b.PoolVersion || a.PoolHash != b.PoolHash || a.APIPort != b.APIPort {
		return false
	}
	return equalStrings(a.Active, b.Active) && equalStrings(a.Labels, b.Labels)
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// reap removes members that went silent.
func (m *Mesh) reap(now time.Time) {
	timeout := m.cfg.FailureTimeout.D()
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, mem := range m.members {
		if now.Sub(mem.LastSeen) > timeout {
			delete(m.members, id)
			if m.log != nil {
				m.log.Warn("mesh: node lost", "node", id, "silent_for", now.Sub(mem.LastSeen).Round(time.Millisecond))
			}
			m.notify()
		}
	}
	for addr, t := range m.peers {
		if now.Sub(t) > 10*timeout {
			delete(m.peers, addr)
		}
	}
	// Keep sequence numbers well past any plausible replay window.
	for id, k := range m.last {
		if _, alive := m.members[id]; !alive && now.Sub(k.at) > 10*time.Minute {
			delete(m.last, id)
		}
	}
}

// Members returns the live members, including this node, sorted by ID.
func (m *Mesh) Members() []Member {
	now := time.Now()
	self := m.self()
	m.mu.Lock()
	self.Links = m.linksLocked(now)
	out := []Member{{Advert: self, Self: true, FirstSeen: m.started, LastSeen: now}}
	if m.conn != nil {
		out[0].Addr = m.conn.LocalAddr().String()
	}
	for _, mem := range m.members {
		if now.Sub(mem.LastSeen) <= m.cfg.FailureTimeout.D() {
			out = append(out, *mem)
		}
	}
	m.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// Eligible returns the members that have been around for join_grace and
// may therefore hold cameras. Every node applies the same rule, so their
// views agree once a newcomer has been heard by all.
func (m *Mesh) Eligible() []Member {
	grace := m.cfg.JoinGrace.D()
	now := time.Now()
	var out []Member
	for _, mem := range m.Members() {
		if now.Sub(mem.FirstSeen) >= grace {
			out = append(out, mem)
		}
	}
	return out
}

// Settling reports whether this node is still in its own join grace.
func (m *Mesh) Settling() bool { return time.Since(m.started) < m.cfg.JoinGrace.D() }

// Stats returns counters.
func (m *Mesh) Stats() Stats {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.stats
}
