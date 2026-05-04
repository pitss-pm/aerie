package node

import (
	"sort"
	"strings"

	"aerie/internal/archive"
	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/memory"
	"aerie/internal/mesh"
	"aerie/internal/redact"
	"aerie/internal/upload"
)

// Status is everything the API reports about the node.
type Status struct {
	Node        string            `json:"node"`
	PoolVersion int64             `json:"pool_version"`
	Memory      memory.Stats      `json:"memory"`
	Buffer      buffer.StoreStats `json:"buffer"`
	Upload      upload.Stats      `json:"upload"`
	Archive     archive.Stats     `json:"archive"`
	Mesh        *MeshStatus       `json:"mesh,omitempty"`
	Cameras     []CameraStatus    `json:"cameras"`
}

// MeshStatus describes the mesh as seen from here.
type MeshStatus struct {
	Members []mesh.Member `json:"members"`
	Stats   mesh.Stats    `json:"stats"`
}

// CameraStatus describes one camera of the pool.
type CameraStatus struct {
	Name    string             `json:"name"`
	URL     string             `json:"url"`
	Owner   string             `json:"owner,omitempty"`
	Here    bool               `json:"running_here"`
	Runtime *CameraRuntime     `json:"runtime,omitempty"`
	Buffer  *buffer.RingStatus `json:"buffer,omitempty"`
}

// Status returns a snapshot.
func (n *Node) Status() Status {
	pool := n.Pool()
	// Cameras is never nil: an empty pool is [], not null, which the UI
	// would take for "still loading".
	st := Status{Node: n.cfg.Node.ID, PoolVersion: pool.Version, Memory: n.gov.Stats(), Cameras: []CameraStatus{},
		Buffer: n.store.Stats(), Upload: n.up.Stats(), Archive: n.arc.Stats()}
	if n.mesh != nil {
		st.Mesh = &MeshStatus{Members: n.mesh.Members(), Stats: n.mesh.Stats()}
	}
	n.mu.Lock()
	names := map[string]bool{}
	for name := range pool.Cameras {
		names[name] = true
	}
	for name := range n.running {
		names[name] = true
	}
	for name := range names {
		cs := CameraStatus{Name: name, URL: redact.String(pool.Cameras[name].URL), Owner: n.assignment[name]}
		if r, ok := n.running[name]; ok {
			rt := r.runtime()
			cs.Here, cs.Runtime = true, &rt
		}
		st.Cameras = append(st.Cameras, cs)
	}
	n.mu.Unlock()
	for i := range st.Cameras {
		if r := n.store.Get(st.Cameras[i].Name); r != nil {
			rs := r.Status()
			st.Cameras[i].Buffer = &rs
		}
	}
	sort.Slice(st.Cameras, func(i, j int) bool { return st.Cameras[i].Name < st.Cameras[j].Name })
	return st
}

// Ring returns a camera's in-memory buffer, or nil.
func (n *Node) Ring(camera string) *buffer.Ring { return n.store.Get(camera) }

// Config returns the node configuration.
func (n *Node) Config() *config.Config { return n.cfg }

// RedactedPool returns the pool with credentials masked.
func (n *Node) RedactedPool() *config.PoolConfig {
	p := *n.Pool()
	cams := make(map[string]config.CameraConfig, len(p.Cameras))
	for k, c := range p.Cameras {
		c.URL = redact.String(c.URL)
		c.FFmpeg.Inputs = nil
		cams[k] = c
	}
	p.Cameras = cams
	if p.Storage.S3.SecretKey != "" {
		p.Storage.S3.SecretKey = "*"
	}
	if p.Storage.S3.AccessKey != "" {
		p.Storage.S3.AccessKey = "*"
	}
	h := map[string]string{}
	for k := range p.Storage.HTTP.Headers {
		h[k] = "*"
	}
	p.Storage.HTTP.Headers = h
	p.Storage.HTTP.URL = redact.String(p.Storage.HTTP.URL)
	mask := func(s *string) {
		if *s != "" {
			*s = "*"
		}
	}
	for _, o := range []*config.OAuthDrive{&p.Storage.GDrive, &p.Storage.OneDrive, &p.Storage.Dropbox} {
		mask(&o.ClientSecret)
		mask(&o.RefreshToken)
	}
	mask(&p.Storage.WebDAV.Password)
	p.Storage.WebDAV.URL = redact.String(p.Storage.WebDAV.URL)
	// The whole SAS query is the credential.
	if u, _, ok := strings.Cut(p.Storage.Azure.ContainerURL, "?"); ok {
		p.Storage.Azure.ContainerURL = u + "?*"
	}
	return &p
}
