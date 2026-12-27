// Package node runs one Aerie node: it decides which cameras this node
// streams, keeps them in memory, uploads them, and talks to the mesh.
package node

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"math"
	"net"
	"net/http"
	"os/exec"
	"reflect"
	"runtime"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"aerie/internal/archive"
	"aerie/internal/backup"
	"aerie/internal/buffer"
	"aerie/internal/camdb"
	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/event"
	"aerie/internal/faces"
	"aerie/internal/hwaccel"
	"aerie/internal/memory"
	"aerie/internal/mesh"
	"aerie/internal/motion"
	"aerie/internal/placement"
	"aerie/internal/source"
	"aerie/internal/sysload"
	"aerie/internal/track"
	"aerie/internal/upload"
	"aerie/internal/workflow"
)

// Node is one running instance.
type Node struct {
	cfg       *config.Config
	log       *slog.Logger
	gov       *memory.Governor
	store     *buffer.Store
	up        *upload.Uploader
	arc       *archive.Archive
	motion    *motion.Tracker
	events    *event.Store
	sys       *sysload.Sampler
	rates     rates
	mesh      *mesh.Mesh
	hasFFmpeg bool
	gpu       *hwaccel.GPU
	gpuMu     sync.Mutex // serialises followGPU
	apiPort   int

	poolCh chan struct{}

	mu         sync.Mutex
	pool       *config.PoolConfig
	running    map[string]*camRunner
	assignment map[string]string
	handoff    map[string]time.Time
	stopping   map[string]chan struct{}
	fetching   map[string]time.Time
	// paused is whether cameras were last started with detection paused for
	// running on battery, under powerMu.
	powerMu sync.Mutex
	paused  bool
	// temperature is what SetTemperature last said, 0 if never.
	temperature float64
	// batteryMu guards battery, which is read while mu is held.
	batteryMu sync.Mutex
	battery   struct {
		known    bool
		level    int
		charging bool
	}
	runCtx  context.Context
	started time.Time

	alertMu sync.Mutex
	alerts  config.AlertConfig // under alertMu

	saveMu sync.Mutex // serialises edits made in the UI
	saved  config.Settings
	disco  discovery
	base   config.StorageConfig // of the configuration file

	trackMu  sync.Mutex
	trackers map[string]*track.Tracker
	looks    map[string]look // by track ID, under trackMu
	// best is the score of each live event's picture; guarded by trackMu, as
	// the trackers and the detector queues are.
	best         map[string]float64
	objectQueues map[string]chan objectJob
	detector     *detect.Remote
	detectorDown atomic.Int64 // unix nanoseconds until which motion stands in
	extrasMu     sync.Mutex
	extras       config.ExtraSetting

	// Face library and the worker that matches faces from event frames.
	faceLib *faces.Library
	faceQ   chan faceJob
	faceMu  sync.Mutex
	// faceLinks keeps the library and the events agreeing on who is who.
	faceLinks sync.Mutex
	faceLast  map[string]time.Time

	// Clients and Viewers are kept by the API.
	Clients, Viewers atomic.Int64
	seen             clientSeen

	speaking  sync.Map // cameras that are saying something now
	workflows *workflow.Engine

	// ptz remembers how each camera is moved.
	ptzMu sync.Mutex
	ptz   map[string]ptzEntry

	// sounds is how loud each camera with sound detection is.
	soundMu sync.Mutex
	sounds  map[string]*soundState

	// cameras records each camera and where it was declared; nil without a
	// settings file.
	cameras *camdb.DB
	// backups saves and restores the configuration; nil when cameras is.
	backups *backup.Service
}

// New builds a node from its configuration.
func New(cfg *config.Config, log *slog.Logger) (*Node, error) {
	n := &Node{
		started: time.Now(),
		cfg:     cfg, log: log, poolCh: make(chan struct{}, 1),
		running: map[string]*camRunner{}, assignment: map[string]string{},
		handoff: map[string]time.Time{}, fetching: map[string]time.Time{}, stopping: map[string]chan struct{}{},
	}
	if cfg.Node.DNS != "" {
		SetDNS(cfg.Node.DNS)
	}
	pool := cfg.Pool
	if kept, err := keptPool(cfg); err != nil {
		log.Warn("the saved camera list cannot be read", "err", err)
	} else if kept != nil {
		pool = *kept
	}
	n.saved, n.base = cfg.Saved, cfg.FileStorage
	n.alerts = cfg.Alerts
	pool = n.openCameras(pool)
	n.pool = &pool
	if cfg.Saved.Extras != nil {
		n.extras = *cfg.Saved.Extras
	}
	if n.base.Type == "" {
		n.base = pool.Storage
	}
	buffer.SetChunkSize(int(cfg.Memory.Chunk))
	n.store = buffer.NewStore(func() int64 { return n.gov.Budget() }, log)
	n.gov = memory.New(cfg.Memory, n.store.Used, log)
	if err := n.gov.CheckMin(); err != nil {
		if cfg.Memory.StrictMin {
			return nil, err
		}
		log.Warn("memory.min cannot be met; buffering at the minimum anyway", "err", err)
	}
	n.gov.OnChange(func(int64) { go n.store.Reclaim() })
	up, err := upload.New(cfg.Node.ID, pool.Storage, log)
	if err != nil {
		return nil, err
	}
	n.up = up
	n.store.OnSegmentClosed(up.Enqueue)
	n.sys = sysload.New()
	n.events = event.New(500, 24*time.Hour)
	n.events.OnCovered(func(camera string, from, to time.Time) bool {
		return len(n.arc.RangeNow(camera, from, to)) > 0
	})
	n.initFaces(cfg.Node.SettingsFile)
	n.trackers = map[string]*track.Tracker{}
	n.looks = map[string]look{}
	n.best, n.objectQueues = map[string]float64{}, map[string]chan objectJob{}
	n.sounds, n.ptz = map[string]*soundState{}, map[string]ptzEntry{}
	if url := cfg.Node.Detector.URL; url != "" {
		n.detector = detect.NewRemote(url)
	}
	n.motion = motion.NewTracker(log)
	n.gpu = hwaccel.New(cfg.Node.FFmpegPath, log)
	n.motion.UseGPU(n.gpu)
	n.motion.OnFrame(n.detected)
	up.OnMotion(n.motion.Lag, n.motion.Count)
	n.arc = archive.New(n.store.Get, log)
	n.arc.OnMotion(n.motion.Count)
	n.arc.SetLibrary(up.Library())
	up.OnUploaded(n.arc.Add)
	_, err = exec.LookPath(cfg.Node.FFmpegPath)
	n.hasFFmpeg = err == nil
	n.loadWorkflows()
	if _, port, err := net.SplitHostPort(cfg.API.Listen); err == nil {
		n.apiPort, _ = strconv.Atoi(port)
	}
	if cfg.Mesh.Enabled {
		n.mesh = mesh.New(cfg.Mesh, n.advert, log)
	}
	return n, nil
}

// Run runs the node until ctx ends, then flushes what it can.
func (n *Node) Run(ctx context.Context) error {
	upCtx, stopUploads := context.WithCancel(context.Background())
	defer stopUploads()
	go n.up.Run(upCtx)
	go n.gpu.SetAll(ctx, n.cfg.Node.GPU, gpuChoices(n.Pool()))
	go n.gov.Run(ctx)
	go n.store.Run(ctx)
	go n.sys.Run(ctx)
	go n.measure(ctx)
	go n.discoverLoop(ctx)
	go n.mergeFacesLoop(ctx)
	go n.watchPower(ctx)
	go n.watchAlerts(ctx)
	messages, unsubscribe := n.events.Subscribe()
	defer unsubscribe()
	go n.watchEvents(ctx, messages)
	saved := make(chan struct{})
	go func() { defer close(saved); n.keepEvents(ctx) }()

	var meshChanged <-chan struct{}
	if n.mesh != nil {
		if err := n.mesh.Start(ctx); err != nil {
			return err
		}
		meshChanged = n.mesh.Changed()
		n.log.Info("mesh started", "node", n.cfg.Node.ID, "bind", n.mesh.LocalAddr().String(), "multicast", n.cfg.Mesh.Multicast)
	}
	n.mu.Lock()
	n.runCtx = ctx
	n.mu.Unlock()

	go n.arc.Run(ctx, n.retention) // reads the mesh, so only once that runs

	n.log.Info("node started", "node", n.cfg.Node.ID, "memory_budget", config.FormatBytes(n.gov.Budget()),
		"storage", n.up.Stats().Sink, "cameras_in_pool", len(n.Pool().CameraNames()), "ffmpeg", n.hasFFmpeg)

	t := time.NewTicker(time.Second)
	defer t.Stop()
	n.reconcile()
	for {
		select {
		case <-ctx.Done():
			err := n.shutdown(upCtx)
			<-saved // the events are written once more on the way out
			return err
		case <-meshChanged:
		case <-n.poolCh:
		case <-t.C:
			n.syncPool()
		}
		n.reconcile()
	}
}

func (n *Node) shutdown(upCtx context.Context) error {
	n.mu.Lock()
	runners := make([]*camRunner, 0, len(n.running))
	for name, r := range n.running {
		runners = append(runners, r)
		delete(n.running, name)
	}
	stopping := make([]chan struct{}, 0, len(n.stopping))
	for _, ch := range n.stopping {
		stopping = append(stopping, ch)
	}
	n.mu.Unlock()
	for _, r := range runners {
		r.stop()
	}
	for _, ch := range stopping {
		<-ch
	}
	timeout := n.cfg.Node.ShutdownTimeout.D()
	n.log.Info("stopping: uploading what is still in memory", "timeout", timeout)
	ctx, cancel := context.WithTimeout(upCtx, timeout)
	defer cancel()
	if !n.up.Drain(ctx) {
		unsent := 0
		for _, r := range n.store.Rings() {
			unsent += r.Unsent()
		}
		n.log.Warn("stopped before every segment was uploaded; they are lost (no local storage)", "segments", unsent)
		return nil
	}
	n.log.Info("all buffered video uploaded")
	return nil
}

// Motion tells what moves on the cameras of this node.
func (n *Node) Motion() *motion.Tracker { return n.motion }

// Archive is the index of recordings.
func (n *Node) Archive() *archive.Archive { return n.arc }

func (n *Node) retention() archive.Policy {
	pool := n.Pool()
	p := archive.Policy{RetentionConfig: pool.Storage.Retention, CameraDays: map[string]float64{}, Leader: true}
	for name, c := range pool.Cameras {
		p.CameraDays[name] = c.RetainDays
	}
	if n.mesh != nil {
		p.Shared = true
		if n.mesh.Settling() {
			p.Leader = false
		}
		for _, m := range n.mesh.Members() { // sorted by id
			p.Leader = p.Leader && m.Self
			break
		}
	}
	return p
}

// assignCameras places the pool. Nodes without ffmpeg cannot detect motion, so
// they only take cameras that want it while no other node can.
func assignCameras(pool *config.PoolConfig, nodes []placement.Node) map[string]string {
	full := []placement.Node{}
	for _, nd := range nodes {
		if nd.HasFFmpeg && !nd.Draining {
			full = append(full, nd)
		}
	}
	specs := cameraSpecs(pool)
	if len(full) == 0 || len(full) == len(nodes) {
		return placement.Assign(specs, nodes)
	}
	var moving, rest []placement.Camera
	for _, c := range specs {
		if pool.Cameras[c.Name].Motion.On() {
			moving = append(moving, c)
		} else {
			rest = append(rest, c)
		}
	}
	out := placement.Assign(rest, nodes)
	maps.Copy(out, placement.Assign(moving, full))
	return out
}

// cameraSpecs turns the pool into placement input.
func cameraSpecs(pool *config.PoolConfig) []placement.Camera {
	var out []placement.Camera
	for _, name := range pool.CameraNames() {
		c := pool.Cameras[name]
		out = append(out, placement.Camera{Name: name, Cost: c.Placement.Cost, Labels: c.Placement.Labels,
			NeedsFFmpeg: c.EffectiveSource() == "ffmpeg"})
	}
	return out
}

func memberNode(m mesh.Member) placement.Node {
	return placement.Node{ID: m.ID, Weight: m.Weight, Labels: m.Labels, MaxCameras: m.MaxCameras,
		HasFFmpeg: m.FFmpeg, Draining: m.Draining}
}

// reconcile starts and stops camera runners to match the assignment.
func (n *Node) reconcile() {
	pool := n.Pool()
	self := n.cfg.Node.ID
	var assign map[string]string
	members := map[string]mesh.Member{}
	if n.mesh == nil {
		a := n.advert()
		assign = placement.Assign(cameraSpecs(pool), []placement.Node{{ID: self, Weight: 1, Labels: a.Labels, HasFFmpeg: a.FFmpeg}})
	} else {
		var nodes []placement.Node
		for _, m := range n.mesh.Eligible() {
			members[m.ID] = m
			if m.PoolHash == "" {
				continue // it has yet to fetch the cameras
			}
			nodes = append(nodes, memberNode(m))
		}
		assign = assignCameras(pool, nodes)
	}

	n.mu.Lock()
	defer n.mu.Unlock()
	if n.runCtx == nil {
		return
	}
	if !equalAssign(n.assignment, assign) {
		mine := 0
		for _, o := range assign {
			if o == self {
				mine++
			}
		}
		n.log.Info("camera assignment", "this_node", mine, "cameras", len(assign), "nodes", max(len(members), 1))
	}
	n.assignment = assign
	now := time.Now()

	for _, name := range pool.CameraNames() {
		cam := pool.Cameras[name]
		key := runnerKey(cam)
		r, running := n.running[name]
		if assign[name] != self {
			continue
		}
		delete(n.handoff, name)
		if running && r.cfgKey == key {
			continue
		}
		if running {
			n.stopLocked(name, r, "configuration changed")
		}
		n.startLocked(name, cam, key)
	}

	for name, r := range n.running {
		owner := assign[name]
		if owner == self && pool.Cameras[name].IsEnabled() {
			continue
		}
		if _, inPool := pool.Cameras[name]; !inPool || !pool.Cameras[name].IsEnabled() || owner == "" {
			n.stopLocked(name, r, "removed from pool")
			continue
		}
		// Make before break: keep streaming until the new owner reports the
		// camera live, or until the handoff timeout.
		began, ok := n.handoff[name]
		if !ok {
			n.handoff[name] = now
			began = now
			n.log.Info("camera moving to another node", "camera", name, "to", owner)
		}
		if m, ok := members[owner]; !ok || contains(m.Active, name) {
			n.stopLocked(name, r, "handed off to "+owner)
		} else if now.Sub(began) > n.cfg.Mesh.HandoffTimeout.D() {
			n.stopLocked(name, r, "handoff timeout; "+owner+" now owns it")
		}
	}

	// Forget rings of cameras we no longer run once everything is uploaded.
	for _, r := range n.store.Rings() {
		if _, ok := n.running[r.Camera()]; !ok {
			n.store.RemoveIfEmpty(r.Camera())
		}
	}
}

func (n *Node) startLocked(name string, cam config.CameraConfig, key string) {
	// Wait for a previous runner of this camera to finish closing its last
	// segment; the next reconcile retries.
	if done, ok := n.stopping[name]; ok {
		select {
		case <-done:
			delete(n.stopping, name)
		default:
			return
		}
	}
	ring := n.store.Ring(name, cam.Buffer, cam.UploadEnabled())
	r := &camRunner{name: name, cfg: cam, cfgKey: key, ring: ring, log: n.log, ffmpeg: n.cfg.Node.FFmpegPath, gpu: n.gpu}
	if cam.SoundDetection.Enabled && !n.PausedOnBattery() {
		r.listen = func(src source.Source) { n.watchSound(name, cam.SoundDetection.Trigger(), src) }
		r.deaf = func() { n.endSound(name) }
	}
	if n.motionAnalysis(name, cam) {
		if n.hasFFmpeg {
			// The mask is checked on the original config; threshold and
			// contour area may be overridden by the Detection page.
			r.motion, r.detector = n.motion, motion.NewDetector(n.Extras().Sensitivity.ApplyMotion(cam.Motion))
		} else {
			n.log.Warn("no ffmpeg on this node, so no motion detection", "camera", name)
		}
		for _, m := range cam.Motion.Mask {
			if !motion.ValidMask(m, cam.Motion.Width, cam.Motion.Height) {
				n.log.Warn("motion mask ignored: it is not a polygon inside the picture", "camera", name, "mask", m)
			}
		}
	}
	r.start(n.runCtx)
	n.running[name] = r
	n.log.Info("camera assigned to this node", "camera", name, "source", cam.EffectiveSource())
}

func (n *Node) stopLocked(name string, r *camRunner, why string) {
	delete(n.running, name)
	delete(n.handoff, name)
	n.log.Info("camera released", "camera", name, "reason", why)
	n.stopping[name] = r.done
	r.cancel() // its ring keeps uploading what is buffered
}

// runnerKey is cameraKey without what a running camera takes over by itself.
func runnerKey(c config.CameraConfig) string {
	c.GPU = ""
	return cameraKey(c)
}

func cameraKey(c config.CameraConfig) string {
	p := config.PoolConfig{Cameras: map[string]config.CameraConfig{"c": c}}
	b, _ := p.Marshal()
	return string(b)
}

func equalAssign(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}

func contains(l []string, s string) bool {
	for _, v := range l {
		if v == s {
			return true
		}
	}
	return false
}

// advert describes this node to the mesh.
func (n *Node) advert() mesh.Advert {
	pool := n.Pool()
	n.mu.Lock()
	var active []string
	for name, r := range n.running {
		if r.streaming() {
			active = append(active, name)
		}
	}
	n.mu.Unlock()
	var bat struct {
		level           int
		charging, known bool
	}
	bat.level, bat.charging, bat.known = n.batteryState()
	sort.Strings(active)
	var battery *mesh.Battery
	if bat.known {
		battery = &mesh.Battery{Level: bat.level, Charging: bat.charging}
	}
	budget := n.gov.Budget()
	return mesh.Advert{
		ID: n.cfg.Node.ID, APIPort: n.apiPort, APIAddr: n.cfg.Mesh.AdvertiseAPI,
		Weight: n.weight(budget), Labels: n.cfg.Node.Labels, MaxCameras: n.cfg.Node.MaxCameras,
		FFmpeg: n.hasFFmpeg, MemBudget: budget, Active: active,
		Draining:    bat.known && !bat.charging && bat.level < n.cfg.Mesh.BatteryLowPercent,
		PoolVersion: pool.Version, PoolHash: pool.Hash(), Load: n.load(),
		Platform: runtime.GOOS, Battery: battery,
	}
}

// weight is the configured weight, or one derived from the memory budget
// in powers of two so that small fluctuations do not move cameras.
func (n *Node) weight(budget int64) float64 {
	if n.cfg.Node.Weight > 0 {
		return n.cfg.Node.Weight
	}
	units := float64(budget) / float64(128<<20)
	if units < 1 {
		return 1
	}
	w := math.Pow(2, math.Floor(math.Log2(units)))
	if n.gov.Pressure() {
		w /= 2
	}
	return math.Max(1, math.Min(w, 64))
}

// SetTemperature reports the device temperature in degrees Celsius (Android,
// which hides its sensors from programs).
func (n *Node) SetTemperature(celsius float64) {
	n.mu.Lock()
	n.temperature = celsius
	n.mu.Unlock()
}

// SetBattery reports the device battery (Android).
func (n *Node) SetBattery(level int, charging bool) {
	n.batteryMu.Lock()
	n.battery.known, n.battery.level, n.battery.charging = true, level, charging
	n.batteryMu.Unlock()
}

// Pool returns the current pool.
func (n *Node) Pool() *config.PoolConfig {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.pool
}

// UpdatePool applies an edited pool. Its version is bumped above the
// current one, so every node of the mesh adopts it.
func (n *Node) UpdatePool(p *config.PoolConfig) error {
	cur := n.Pool()
	if p.Version <= cur.Version {
		p.Version = cur.Version + 1
	}
	return n.applyPool(p)
}

func (n *Node) applyPool(p *config.PoolConfig) error {
	p.ApplyDefaults()
	if err := p.Validate(); err != nil {
		return err
	}
	if !reflect.DeepEqual(p.Storage, n.Pool().Storage) {
		if err := n.up.SetStorage(p.Storage); err != nil {
			return err
		}
		// A new retention policy alone does not change what is stored.
		was, now := n.Pool().Storage, p.Storage
		was.Retention, now.Retention = config.RetentionConfig{}, config.RetentionConfig{}
		was.MinFileSize, was.MaxFileWait = now.MinFileSize, now.MaxFileWait
		was.MaxUploadRate, was.Concurrency = now.MaxUploadRate, now.Concurrency
		if reflect.DeepEqual(was, now) {
			n.arc.KeepLibrary(n.up.Library())
		} else {
			n.arc.SetLibrary(n.up.Library())
		}
	}
	n.mu.Lock()
	n.pool = p
	n.mu.Unlock()
	go n.followGPU()
	n.keep(p)
	n.recordCameras(p)
	n.log.Info("pool updated", "version", p.Version, "cameras", len(p.CameraNames()))
	select {
	case n.poolCh <- struct{}{}:
	default:
	}
	return nil
}

// SealedPool returns the pool encrypted for mesh peers.
func (n *Node) SealedPool() ([]byte, error) {
	if n.mesh == nil {
		return nil, errors.New("mesh disabled")
	}
	b, err := n.Pool().Marshal()
	if err != nil {
		return nil, err
	}
	return n.mesh.Keys().Seal(b)
}

// syncPool fetches the pool from a peer that has a newer one.
func (n *Node) syncPool() {
	if n.mesh == nil {
		return
	}
	cur := n.Pool()
	curHash := cur.Hash()
	var best *mesh.Member
	for _, m := range n.mesh.Members() {
		if m.Self || !config.Newer(m.PoolVersion, m.PoolHash, cur.Version, curHash) {
			continue
		}
		if best == nil || config.Newer(m.PoolVersion, m.PoolHash, best.PoolVersion, best.PoolHash) {
			mm := m
			best = &mm
		}
	}
	if best == nil {
		return
	}
	n.mu.Lock()
	if time.Since(n.fetching[best.ID]) < 5*time.Second {
		n.mu.Unlock()
		return
	}
	n.fetching[best.ID] = time.Now()
	n.mu.Unlock()
	go func() {
		p, err := n.fetchPool(*best)
		if err != nil {
			n.log.Warn("could not fetch the pool from a peer", "node", best.ID, "err", err)
			return
		}
		if !config.Newer(p.Version, p.Hash(), n.Pool().Version, n.Pool().Hash()) {
			return
		}
		if err := n.applyPool(p); err != nil {
			n.log.Warn("peer sent an invalid pool", "node", best.ID, "err", err)
		}
	}()
}

func (n *Node) fetchPool(m mesh.Member) (*config.PoolConfig, error) {
	base := m.APIURL()
	if base == "" {
		return nil, errors.New("peer has no API address")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/mesh/pool", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status %s", resp.Status)
	}
	sealed, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	plain, err := n.mesh.Keys().Open(sealed)
	if err != nil {
		return nil, fmt.Errorf("decrypt: %w", err)
	}
	return config.ParsePool(plain)
}

var (
	dnsServer atomic.Value // string
	dnsOnce   sync.Once
)

// SetDNS points Go's resolver at server, for systems without resolv.conf. A
// phone calls it again when it changes networks.
func SetDNS(server string) {
	if server == "" {
		return
	}
	if _, _, err := net.SplitHostPort(server); err != nil {
		server = net.JoinHostPort(server, "53")
	}
	dnsServer.Store(server)
	dnsOnce.Do(func() {
		net.DefaultResolver = &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, network, dnsServer.Load().(string))
		}}
	})
}
