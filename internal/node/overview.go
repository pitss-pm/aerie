package node

import (
	"aerie/internal/upload"
	"context"
	"maps"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"aerie/internal/mesh"
)

// rates are this node's own traffic, averaged over a few seconds.
type rates struct {
	mu      sync.Mutex
	cameras map[string]int64
	upload  int64
	// received adds up across cameras that come and go.
	received int64
	seen     map[string]int64
}

// measure keeps the rates current. Uploads come in bursts, one recording at a
// time, so they are averaged for longer than cameras.
func (n *Node) measure(ctx context.Context) {
	const every, window = 2 * time.Second, 15
	type reading struct {
		at       time.Time
		cameras  map[string]int64
		uploaded int64
	}
	var past []reading
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		now := reading{at: time.Now(), cameras: map[string]int64{}, uploaded: n.up.Stats().Bytes}
		n.mu.Lock()
		for name, r := range n.running {
			now.cameras[name] = r.ring.Status().BytesIn
		}
		n.mu.Unlock()
		n.rates.mu.Lock()
		if n.rates.seen == nil {
			n.rates.seen = map[string]int64{}
		}
		for name, v := range now.cameras {
			if was := n.rates.seen[name]; v >= was {
				n.rates.received += v - was
			} else {
				n.rates.received += v
			}
			n.rates.seen[name] = v
		}
		n.rates.mu.Unlock()
		if past = append(past, now); len(past) > window+1 {
			past = past[1:]
		}
		cams := map[string]int64{}
		recent := past[max(len(past)-4, 0)]
		for name, v := range now.cameras {
			if was, ok := recent.cameras[name]; ok && now.at.After(recent.at) {
				cams[name] = max(int64(float64(v-was)/now.at.Sub(recent.at).Seconds()), 0)
			}
		}
		up := int64(0)
		if secs := now.at.Sub(past[0].at).Seconds(); secs > 0 {
			up = int64(float64(now.uploaded-past[0].uploaded) / secs)
		}
		n.rates.mu.Lock()
		n.rates.cameras, n.rates.upload = cams, up
		n.rates.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (n *Node) load() *mesh.Load {
	folder := "/"
	if n.cfg.Node.PoolFile != "" {
		folder = filepath.Dir(n.cfg.Node.PoolFile)
	}
	up := n.up.Detail()
	l := &mesh.Load{Load: n.sys.Load(), Sent: up.Bytes, MemUsed: n.store.Used(), Pressure: n.gov.Pressure(),
		Clients: n.Clients.Load(), Viewers: n.Viewers.Load(),
		UploadQueues: up.Cameras, UploadActive: up.InProgress, UploadLog: recent(up.Log, 10)}
	n.mu.Lock()
	if n.temperature > 0 {
		l.Temp = n.temperature
	}
	n.mu.Unlock()
	rings := n.store.Rings()
	if len(rings) > 0 {
		l.Buffers = make(map[string]mesh.Buffer, len(rings))
		for _, r := range rings {
			st := r.Status()
			l.Buffers[st.Camera] = mesh.Buffer{Segments: st.Segments, Bytes: st.MemoryBytes,
				Pending: st.PendingBytes, PendingSegments: st.PendingCount}
		}
	}
	n.rates.mu.Lock()
	defer n.rates.mu.Unlock()
	l.Cameras, l.Upload, l.Received = maps.Clone(n.rates.cameras), n.rates.upload, n.rates.received
	if total, free, err := upload.DiskSpace(folder); err == nil {
		l.DiskTotal, l.DiskFree = total, free
	}
	identified := n.identities(time.Now())
	for name := range l.Cameras {
		if n.motion.Active(name) {
			l.Motion = append(l.Motion, name)
		}
		if c := n.persons(name, time.Now()); c > 0 {
			if l.Persons == nil {
				l.Persons = map[string]int{}
			}
			l.Persons[name] = c
		}
		if tags := identified[name]; len(tags) > 0 {
			if l.Known == nil {
				l.Known = map[string][]string{}
			}
			l.Known[name] = tags
		}
	}
	sort.Strings(l.Motion)
	return l
}

// recent keeps at most n of the newest entries.
func recent[T any](list []T, n int) []T {
	if len(list) > n {
		return list[:n]
	}
	return list
}

// Overview is the whole system as seen from this node, for the mesh page and
// the status bar. It holds no addresses of cameras and no credentials.
type Overview struct {
	Node        string           `json:"node"`
	Mesh        bool             `json:"mesh"`
	Settling    bool             `json:"settling"`
	Timeout     float64          `json:"failure_timeout"` // seconds
	Nodes       []OverviewNode   `json:"nodes"`
	Cameras     []OverviewCamera `json:"cameras"`
	Storage     OverviewStorage  `json:"storage"`
	Uploads     upload.Activity  `json:"uploads"`
	PoolVersion int64            `json:"pool_version"`
	Discovery   OverviewSearch   `json:"discovery"`
	// Network is how this node is reached.
	Network OverviewNetwork `json:"network"`
	// Groups are this node's camera groups, by name.
	Groups map[string][]string `json:"groups,omitempty"`
}

// OverviewSearch is the state of looking for cameras.
type OverviewSearch struct {
	Auto  bool      `json:"auto"`
	Last  time.Time `json:"last,omitzero"`
	Found int       `json:"found"` // seen but not added
	Added int       `json:"added"`
}

// OverviewNode is one live node.
type OverviewNode struct {
	ID          string               `json:"id"`
	Self        bool                 `json:"self"`
	Addr        string               `json:"addr,omitempty"`
	UI          string               `json:"ui,omitempty"`
	Up          float64              `json:"up"`   // seconds since it was first seen
	Seen        float64              `json:"seen"` // seconds since it was last heard
	Weight      float64              `json:"weight"`
	MaxCameras  int                  `json:"max_cameras"`
	FFmpeg      bool                 `json:"ffmpeg"`
	Draining    bool                 `json:"draining"`
	Leader      bool                 `json:"leader"`
	Labels      []string             `json:"labels"`
	Platform    string               `json:"platform"`
	Battery     *mesh.Battery        `json:"battery,omitempty"`
	MemBudget   int64                `json:"mem_budget"`
	PoolVersion int64                `json:"pool_version"`
	Load        *mesh.Load           `json:"load"`
	Links       map[string]mesh.Link `json:"links"`
}

// OverviewCamera says who records a camera.
type OverviewCamera struct {
	Name   string `json:"name"`
	Owner  string `json:"owner"`  // who should
	Active string `json:"active"` // who does
	Rate   int64  `json:"rate"`
	Motion bool   `json:"motion"`
	// Persons is how many people are in view.
	Persons int `json:"persons"`
	// Known tags the identified people among them.
	Known []string `json:"known,omitempty"`
	// Known only on the node itself.
	FPS    float64 `json:"fps"`
	Error  string  `json:"error,omitempty"`
	Upload bool    `json:"upload"`
	On     bool    `json:"on"`
	// What this camera holds in memory and still has to upload here.
	MemoryBytes     int64         `json:"memory_bytes"`
	PendingBytes    int64         `json:"pending_bytes"`
	PendingSegments int           `json:"pending_segments"`
	Queue           *upload.Queue `json:"queue,omitempty"`
}

// OverviewStorage is where recordings go.
type OverviewStorage struct {
	Type       string    `json:"type"`
	Name       string    `json:"name"`
	Detail     string    `json:"detail,omitempty"`
	Total      int64     `json:"total"`
	Used       int64     `json:"used"`
	Recordings int       `json:"recordings"`
	Bytes      int64     `json:"bytes"`
	Queued     int       `json:"queued"`
	Failures   int64     `json:"failures"`
	LastUpload time.Time `json:"last_upload,omitzero"`
	// Error is set while the latest upload has failed.
	Error string `json:"error,omitempty"`
}

var storageNames = map[string]string{"gdrive": "Google Drive", "onedrive": "OneDrive", "dropbox": "Dropbox", "webdav": "WebDAV",
	"azure": "Azure Blob Storage", "s3": "S3 storage", "http": "HTTP storage", "disk": "Local disk", "discard": "Memory only"}

// Overview returns a snapshot.
func (n *Node) Overview() Overview {
	pool := n.Pool()
	st := n.Status()
	activity := n.up.Activity()
	byCamera := map[string]upload.Queue{}
	for _, q := range activity.Cameras {
		byCamera[q.Camera] = q
	}
	o := Overview{Node: n.cfg.Node.ID, Mesh: n.mesh != nil, PoolVersion: pool.Version, Nodes: []OverviewNode{}, Cameras: []OverviewCamera{}, Uploads: activity, Groups: n.Extras().Groups}
	var members []mesh.Member
	if n.mesh != nil {
		o.Settling, o.Timeout = n.mesh.Settling(), n.cfg.Mesh.FailureTimeout.D().Seconds()
		members = st.Mesh.Members
	} else {
		members = []mesh.Member{{Advert: n.advert(), Self: true, FirstSeen: n.started, LastSeen: time.Now()}}
	}
	active, rate, moving := map[string]string{}, map[string]int64{}, map[string]bool{}
	persons, known := map[string]int{}, map[string][]string{}
	for i, m := range members { // sorted by id: the first one leads
		on := OverviewNode{ID: m.ID, Self: m.Self, Up: time.Since(m.FirstSeen).Seconds(), Seen: time.Since(m.LastSeen).Seconds(),
			Weight: m.Weight, MaxCameras: m.MaxCameras, FFmpeg: m.FFmpeg, Draining: m.Draining, Leader: i == 0,
			Labels: m.Labels, Platform: m.Platform, Battery: m.Battery, MemBudget: m.MemBudget, PoolVersion: m.PoolVersion, Load: m.Load, Links: m.Links}
		if !m.Self {
			on.Addr, on.UI = m.Addr, m.APIURL()
		}
		o.Nodes = append(o.Nodes, on)
		for _, c := range m.Active {
			if active[c] == "" || m.Self {
				active[c] = m.ID
			}
		}
		if m.Load != nil {
			for c, v := range m.Load.Cameras {
				rate[c] = max(rate[c], v)
			}
			for _, c := range m.Load.Motion {
				moving[c] = true
			}
			// Two nodes on one camera during a handover see the same people.
			for c, v := range m.Load.Persons {
				persons[c] = max(persons[c], v)
			}
			for c, tags := range m.Load.Known {
				known[c] = append(known[c], tags...)
				slices.Sort(known[c])
				known[c] = slices.Compact(known[c])
			}
		}
	}
	for _, c := range st.Cameras {
		pc, ok := pool.Cameras[c.Name]
		oc := OverviewCamera{Name: c.Name, Owner: c.Owner, Active: active[c.Name], Rate: rate[c.Name],
			Motion: moving[c.Name], Persons: persons[c.Name], Known: known[c.Name], On: ok && pc.IsEnabled(), Upload: pc.UploadEnabled()}
		if c.Buffer != nil {
			oc.MemoryBytes, oc.PendingBytes, oc.PendingSegments = c.Buffer.MemoryBytes, c.Buffer.PendingBytes, c.Buffer.PendingCount
		}
		if q, found := byCamera[c.Name]; found {
			oc.Queue = &q
		}
		if c.Runtime != nil {
			oc.FPS = c.Runtime.FPS
			if c.Runtime.State != "streaming" {
				oc.Error = c.Runtime.LastError
			}
		}
		o.Cameras = append(o.Cameras, oc)
	}
	s := pool.Storage
	o.Storage = OverviewStorage{Type: s.Type, Name: storageNames[s.Type], Total: st.Archive.QuotaTotal, Used: st.Archive.QuotaUsed,
		Recordings: st.Archive.Recordings, Bytes: st.Archive.Bytes, Queued: st.Upload.Queued + st.Upload.InFlight,
		Failures: st.Upload.Failures, LastUpload: st.Upload.LastUpload}
	if s.Type == "s3" {
		o.Storage.Detail = s.S3.Bucket
	} else if s.Type == "disk" {
		o.Storage.Detail = s.Disk.Path
	}
	if f := n.up.FailingSince(); !f.IsZero() {
		o.Storage.Error = st.Upload.LastError
	}
	if o.Storage.Error == "" && strings.HasPrefix(st.Archive.LastError, "list recordings") {
		o.Storage.Error = st.Archive.LastError
	}
	o.Network = n.network()
	d := n.Discovery()
	o.Discovery = OverviewSearch{Auto: d.Auto, Last: d.Last, Found: len(d.Found), Added: len(d.Added)}
	return o
}
