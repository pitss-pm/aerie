package node

import (
	"context"
	"fmt"
	"maps"
	"net"
	"slices"
	"strings"
	"sync"
	"time"

	"aerie/internal/camdb"
	"aerie/internal/config"
	"aerie/internal/discover"
	"aerie/internal/redact"
)

type discovery struct {
	scanning sync.Mutex // one scan at a time

	mu    sync.Mutex
	busy  bool
	found []discover.Found
	last  time.Time
	wake  chan struct{}
	// networks are those the system told us about (Android).
	networks []string
	// adding names the cameras being added from a search.
	adding map[string]bool
	// candidates replaces the network scan (tests).
	candidates func() []string
}

// Discovery is what the settings page shows.
type Discovery struct {
	Auto     bool             `json:"auto"`
	Scanning bool             `json:"scanning"`
	Last     time.Time        `json:"last,omitzero"`
	Found    []discover.Found `json:"found"` // not added
	Added    []AddedCamera    `json:"added"`
	// Cameras are all cameras, with where each was declared.
	Cameras []DeclaredCamera `json:"cameras"`
}

// AddedCamera is one that was found earlier.
type AddedCamera struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	Like    string `json:"like"`
}

// DeclaredCamera is a camera and where it came from: yaml, discovered or
// manual.
type DeclaredCamera struct {
	Name    string `json:"name"`
	Address string `json:"address"` // host:port, without any password
	Source  string `json:"source"`
}

// declared lists the cameras for the settings page.
func (n *Node) declared() []DeclaredCamera {
	out := []DeclaredCamera{}
	if n.cameras == nil {
		return out
	}
	sources, err := n.cameras.Sources()
	if err != nil {
		n.log.Warn("cannot read the camera database", "err", err)
		return out
	}
	pool := n.Pool()
	for _, name := range pool.CameraNames() {
		if s := sources[name]; s != "" {
			out = append(out, DeclaredCamera{name, discover.Address(pool.Cameras[name].URL), s})
		}
	}
	return out
}

// CreateCamera adds a camera by hand.
func (n *Node) CreateCamera(name, address string) error {
	if n.cameras == nil {
		return bad("Adding cameras needs node.settings_file.")
	}
	name, address = strings.TrimSpace(name), strings.TrimSpace(address)
	if discover.Address(address) == "" {
		return bad("Enter the camera's address, which starts with rtsp://.")
	}
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	cur := n.Pool()
	if _, ok := cur.Cameras[name]; ok {
		return bad("There is already a camera with that name.")
	}
	p := *cur
	p.Cameras = maps.Clone(cur.Cameras)
	if p.Cameras == nil {
		p.Cameras = map[string]config.CameraConfig{}
	}
	p.Cameras[name] = config.CameraConfig{URL: address}
	if r := n.saved.Recording; r != nil {
		r.Apply(&p)
	}
	p.Version = cur.Version + 1
	if err := n.UpdatePool(&p); err != nil {
		return bad("%s", redact.String(err.Error()))
	}
	s := n.saved
	s.PoolVersion = p.Version
	return n.save(s)
}

// SetNetworks names the networks this device is on, where Go cannot ask.
func (n *Node) SetNetworks(cidrs []string) {
	n.disco.mu.Lock()
	defer n.disco.mu.Unlock()
	n.disco.networks = cidrs
}

// SetCandidates replaces the network scan (tests). Call before Run.
func (n *Node) SetCandidates(f func() []string) { n.disco.candidates = f }

func (n *Node) savedDiscovery() config.DiscoverySettings {
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	var d config.DiscoverySettings
	if n.saved.Discovery != nil {
		d = *n.saved.Discovery
	}
	d.Added, d.Moved, d.MACs = maps.Clone(d.Added), maps.Clone(d.Moved), maps.Clone(d.MACs)
	d.Ignored = slices.Clone(d.Ignored)
	if d.Added == nil {
		d.Added = map[string]config.AddedCamera{}
	}
	if d.Moved == nil {
		d.Moved = map[string]string{}
	}
	if d.MACs == nil {
		d.MACs = map[string]string{}
	}
	return d
}

func (n *Node) autoDiscovery() bool {
	if d := n.savedDiscovery(); d.Auto != nil {
		return *d.Auto
	}
	return n.cfg.Discovery.Auto
}

// Discovery returns a snapshot.
func (n *Node) Discovery() Discovery {
	d := n.savedDiscovery()
	out := Discovery{Auto: n.autoDiscovery(), Found: []discover.Found{}, Added: []AddedCamera{}, Cameras: n.declared()}
	for _, name := range slices.Sorted(maps.Keys(d.Added)) {
		out.Added = append(out.Added, AddedCamera{name, d.Added[name].Address, d.Added[name].Like})
	}
	n.disco.mu.Lock()
	defer n.disco.mu.Unlock()
	out.Scanning, out.Last = n.disco.busy, n.disco.last
	out.Found = append(out.Found, n.disco.found...)
	return out
}

func (n *Node) wakeDiscovery() chan struct{} {
	n.disco.mu.Lock()
	defer n.disco.mu.Unlock()
	if n.disco.wake == nil {
		n.disco.wake = make(chan struct{}, 1)
	}
	return n.disco.wake
}

// ScanCameras looks now, without waiting for the result.
func (n *Node) ScanCameras() {
	n.disco.mu.Lock()
	n.disco.busy = true
	n.disco.mu.Unlock()
	select {
	case n.wakeDiscovery() <- struct{}{}:
	default:
	}
}

func (n *Node) discoverLoop(ctx context.Context) {
	wake := n.wakeDiscovery()
	// Give the configured cameras a moment to connect first.
	delay := 15 * time.Second
	for {
		asked := false
		select {
		case <-ctx.Done():
			return
		case <-wake:
			asked = true
		case <-time.After(delay):
		}
		delay = n.cfg.Discovery.Interval.D()
		// A camera that is gone may only have a new address: look sooner.
		if n.silentCamera() {
			delay = min(delay, 30*time.Second)
		}
		leads := n.mesh == nil || n.retention().Leader
		if asked || n.autoDiscovery() && leads {
			n.Discover(ctx)
		}
	}
}

func (n *Node) silentCamera() bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, r := range n.running {
		if !r.streaming() {
			return true
		}
	}
	return false
}

// Discover scans once. With automatic discovery on, what is found is added.
func (n *Node) Discover(ctx context.Context) {
	n.disco.scanning.Lock()
	defer n.disco.scanning.Unlock()
	n.disco.mu.Lock()
	n.disco.busy = true
	n.disco.mu.Unlock()

	pool := n.Pool()
	var known []discover.Known
	for _, name := range pool.CameraNames() {
		known = append(known, discover.Known{Name: name, URL: pool.Cameras[name].URL})
	}
	var candidates []string
	if f := n.disco.candidates; f != nil {
		candidates = f()
	} else {
		n.disco.mu.Lock()
		extra := slices.Concat(n.cfg.Discovery.Networks, n.disco.networks)
		n.disco.mu.Unlock()
		candidates = discover.Candidates(known, append(extra, discover.LocalNetworks()...))
	}
	began := time.Now()
	onvif := n.cfg.Discovery.ONVIF
	found := discover.Scan(ctx, known, candidates, discover.Login{Username: onvif.Username, Password: onvif.Password})
	var rest []discover.Found
	if ctx.Err() == nil {
		rest = n.use(found, known)
	}
	n.disco.mu.Lock()
	n.disco.busy, n.disco.found, n.disco.last = false, rest, time.Now()
	n.disco.mu.Unlock()
	n.log.Debug("camera scan", "asked", len(candidates), "alike", len(found), "took", time.Since(began).Round(time.Millisecond))
}

// use follows cameras that changed address and, when that is on, adds new
// ones. It returns those that are left over.
func (n *Node) use(found []discover.Found, known []discover.Known) []discover.Found {
	auto := n.autoDiscovery()
	d := n.savedDiscovery()
	changed := false
	for _, k := range known {
		if mac := discover.MAC(discover.Address(k.URL)); mac != "" && d.MACs[k.Name] != mac {
			d.MACs[k.Name], changed = mac, true
		}
	}
	// Cameras that do not answer at their address.
	var silent []discover.Known
	for _, k := range known {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		if _, err := discover.Fingerprint(ctx, discover.Address(k.URL)); err != nil {
			silent = append(silent, k)
		}
		cancel()
	}
	var rest []discover.Found
	var add []discover.Found
	move := func(name, address string) {
		if a, ok := d.Added[name]; ok {
			a.Address = address
			d.Added[name] = a
		} else {
			d.Moved[name] = address
		}
		silent = slices.DeleteFunc(silent, func(k discover.Known) bool { return k.Name == name })
		changed = true
		n.log.Info("camera found at a new address", "camera", name, "address", address)
	}
	for _, f := range found {
		if slices.Contains(d.Ignored, f.Address) || f.MAC != "" && slices.Contains(d.Ignored, f.MAC) {
			continue
		}
		moved := ""
		for name, mac := range d.MACs {
			if f.MAC != "" && mac == f.MAC && slices.ContainsFunc(known, func(k discover.Known) bool { return k.Name == name }) {
				moved = name
			}
		}
		// Where the system does not tell MACs, a camera that went silent and a
		// device that sends at the same path are taken to be the same one.
		same := slices.IndexFunc(silent, func(k discover.Known) bool {
			if f.URL != "" {
				return false // an address of its own says nothing about another
			}
			i := slices.IndexFunc(known, func(l discover.Known) bool { return l.Name == f.Like })
			return i >= 0 && samePath(k.URL, known[i].URL) && (f.MAC == "" || d.MACs[k.Name] == "")
		})
		switch {
		case f.Problem != "":
			rest = append(rest, f)
		case moved != "":
			// The same device at another address, if the old one is silent.
			if slices.ContainsFunc(silent, func(k discover.Known) bool { return k.Name == moved }) {
				move(moved, f.Address)
			}
		case same >= 0:
			move(silent[same].Name, f.Address)
		case auto:
			add = append(add, f)
		default:
			rest = append(rest, f)
		}
	}
	if !changed && len(add) == 0 {
		return rest
	}
	if err := n.changeCameras(d, add, nil); err != nil {
		n.log.Warn("could not add the cameras that were found", "err", err)
		return append(rest, add...)
	}
	return rest
}

// samePath tells whether two camera URLs differ only in the device.
func samePath(a, b string) bool {
	x, ok1 := discover.WithAddress(a, "x:1")
	y, ok2 := discover.WithAddress(b, "x:1")
	return ok1 && ok2 && x == y
}

// newName follows how the cameras are named: cpplus_55 gives cpplus_80 for
// the device at ….80.
func newName(like, address string, taken func(string) bool) string {
	stem := "camera"
	if i := strings.LastIndex(like, "_"); i > 0 {
		stem = like[:i]
	}
	host, port, _ := net.SplitHostPort(address)
	last := host[strings.LastIndexAny(host, ".:")+1:]
	if ip := net.ParseIP(host); ip == nil || ip.IsLoopback() {
		last = port
	}
	name := fmt.Sprintf("%s_%s", stem, last)
	for i := 2; taken(name); i++ {
		name = fmt.Sprintf("%s_%s_%d", stem, last, i)
	}
	return name
}

// changeCameras applies d with new cameras added and some removed, and saves.
func (n *Node) changeCameras(d config.DiscoverySettings, add []discover.Found, remove []string) error {
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	cur := n.Pool()
	p := *cur
	p.Cameras = maps.Clone(cur.Cameras)
	for _, name := range remove {
		delete(p.Cameras, name)
	}
	var names []string
	for _, f := range add {
		if slices.ContainsFunc(slices.Collect(maps.Values(p.Cameras)), func(c config.CameraConfig) bool { return discover.Address(c.URL) == f.Address }) {
			continue
		}
		name := newName(f.Like, f.Address, func(s string) bool { _, ok := p.Cameras[s]; return ok })
		d.Added[name] = config.AddedCamera{Address: f.Address, Like: f.Like}
		if f.MAC != "" {
			d.MACs[name] = f.MAC
		}
		if like, ok := p.Cameras[f.Like]; ok && f.URL != "" {
			like.URL, like.FFmpeg.Inputs = f.URL, nil
			p.Cameras[name] = like
		}
		d.Apply(&p)
		if _, ok := p.Cameras[name]; !ok {
			delete(d.Added, name)
			continue
		}
		names = append(names, name)
	}
	d.Apply(&p)
	// Addresses of cameras that are already in the pool change too.
	for name, a := range d.Added {
		if cam, ok := p.Cameras[name]; ok {
			if u, ok := discover.WithAddress(cam.URL, a.Address); ok {
				cam.URL = u
				p.Cameras[name] = cam
			}
		}
	}
	config.ApplyCameras(n.saved.Cameras, &p)
	n.disco.mu.Lock()
	n.disco.adding = map[string]bool{}
	for _, name := range names {
		n.disco.adding[name] = true
	}
	n.disco.mu.Unlock()
	s := n.saved
	s.Discovery = &d
	if !reflectEqualCameras(cur.Cameras, p.Cameras) {
		p.Version = cur.Version + 1
		if err := n.UpdatePool(&p); err != nil {
			return err
		}
		s.PoolVersion = p.Version
	}
	for _, name := range names {
		n.log.Info("camera added", "camera", name, "address", d.Added[name].Address, "like", d.Added[name].Like)
	}
	return n.save(s)
}

func reflectEqualCameras(a, b map[string]config.CameraConfig) bool {
	return maps.EqualFunc(a, b, func(x, y config.CameraConfig) bool { return cameraKey(x) == cameraKey(y) })
}

// SetAutoDiscovery turns adding cameras by itself on or off.
func (n *Node) SetAutoDiscovery(on bool) error {
	d := n.savedDiscovery()
	d.Auto = &on
	n.saveMu.Lock()
	s := n.saved
	s.Discovery = &d
	err := n.save(s)
	n.saveMu.Unlock()
	if on {
		n.ScanCameras()
	}
	return err
}

// AddCamera adds one that the last scan found.
func (n *Node) AddCamera(address string) error {
	n.disco.mu.Lock()
	i := slices.IndexFunc(n.disco.found, func(f discover.Found) bool { return f.Address == address && f.Problem == "" })
	var f discover.Found
	if i >= 0 {
		f = n.disco.found[i]
		n.disco.found = slices.Delete(n.disco.found, i, i+1)
	}
	n.disco.mu.Unlock()
	if i < 0 {
		return bad("That camera is no longer there. Search again.")
	}
	d := n.savedDiscovery()
	d.Ignored = slices.DeleteFunc(d.Ignored, func(s string) bool { return s == f.Address || s == f.MAC })
	return n.changeCameras(d, []discover.Found{f}, nil)
}

// RemoveCamera takes out a camera that was found, for good. Its recordings
// stay.
func (n *Node) RemoveCamera(name string) error {
	d := n.savedDiscovery()
	a, ok := d.Added[name]
	if !ok {
		for _, c := range n.declared() {
			if c.Name == name && c.Source != camdb.YAML {
				return n.changeCameras(d, nil, []string{name})
			}
		}
		return bad("This camera is in the configuration file: remove it there.")
	}
	ignore := a.Address
	if mac := d.MACs[name]; mac != "" {
		ignore = mac
	}
	d.Ignored = append(d.Ignored, ignore)
	delete(d.Added, name)
	delete(d.MACs, name)
	return n.changeCameras(d, nil, []string{name})
}
