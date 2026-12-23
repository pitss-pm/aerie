// Package api serves Aerie's HTTP API. Everything it serves comes from
// memory.
package api

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"aerie/internal/config"
	"aerie/internal/live"
	"aerie/internal/node"
)

// Server is the API.
type Server struct {
	n     *node.Node
	token string
	mux   *http.ServeMux
	snaps snapshots
	nvr   *nvrAPI
}

// New builds the API for a node.
func New(n *node.Node) *Server {
	s := &Server{n: n, token: n.Config().API.Token, mux: http.NewServeMux()}
	s.mux.HandleFunc("GET /api/cameras/{name}/latest.jpg", s.auth(s.latest))
	s.mux.HandleFunc("GET /api/health", s.health)
	s.mux.HandleFunc("GET /api/stats", s.auth(s.stats))
	s.mux.HandleFunc("GET /api/aerie/stats", s.auth(s.aerieStats))
	s.mux.HandleFunc("GET /api/cameras", s.auth(s.cameras))
	s.mux.HandleFunc("GET /api/cameras/{name}/segments", s.auth(s.segments))
	s.mux.HandleFunc("GET /api/cameras/{name}/segments/{seq}", s.auth(s.segment))
	s.mux.HandleFunc("GET /api/cameras/{name}/live.ts", s.auth(s.live))
	s.mux.HandleFunc("GET /api/pool", s.auth(s.getPool))
	s.mux.HandleFunc("PUT /api/pool", s.auth(s.putPool))
	s.mux.HandleFunc("GET /mesh/pool", s.meshPool)
	s.mux.HandleFunc("GET /metrics", s.auth(s.metrics))
	return s
}

// Handler returns the HTTP handler.
func (s *Server) Handler() http.Handler { return s.mux }

// ListenAndServe serves until ctx ends.
func (s *Server) ListenAndServe(ctx context.Context, addr string) error {
	if s.nvr != nil {
		go s.nvr.record(ctx.Done())
	}
	srv := &http.Server{Addr: addr, Handler: s.mux, ReadHeaderTimeout: 10 * time.Second}
	srv.ConnState = func(_ net.Conn, c http.ConnState) {
		switch c {
		case http.StateNew:
			s.n.Clients.Add(1)
		case http.StateClosed, http.StateHijacked: // websockets go on as viewers
			s.n.Clients.Add(-1)
		}
	}
	secure, err := s.secureServer(srv)
	if err != nil {
		return err
	}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(sctx)
		if secure != nil {
			secure.Shutdown(sctx)
		}
	}()
	err = srv.ListenAndServe()
	if err == http.ErrServerClosed {
		return nil
	}
	return err
}

func (s *Server) auth(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.token != "" {
			got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if got == "" {
				got = r.URL.Query().Get("token") // for players that cannot set headers
			}
			if subtle.ConstantTimeCompare([]byte(got), []byte(s.token)) != 1 && !s.session(r) {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
		}
		if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
			s.n.SawClient(host)
		}
		h(w, r)
	}
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	enc.Encode(v)
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]string{"status": "ok", "node": s.n.Config().Node.ID})
}

// stats is in the extended NVR format when that API is on; aerieStats never is.
func (s *Server) stats(w http.ResponseWriter, r *http.Request) {
	if s.nvr != nil && s.nvr.extended {
		writeJSON(w, s.nvr.stats())
		return
	}
	s.aerieStats(w, r)
}

func (s *Server) aerieStats(w http.ResponseWriter, _ *http.Request) { writeJSON(w, s.n.Status()) }

func (s *Server) cameras(w http.ResponseWriter, _ *http.Request) { writeJSON(w, s.n.Status().Cameras) }

func (s *Server) segments(w http.ResponseWriter, r *http.Request) {
	ring := s.n.Ring(r.PathValue("name"))
	if ring == nil {
		http.Error(w, "camera has no video in memory on this node", http.StatusNotFound)
		return
	}
	writeJSON(w, ring.Segments())
}

func (s *Server) segment(w http.ResponseWriter, r *http.Request) {
	ring := s.n.Ring(r.PathValue("name"))
	seq, err := strconv.ParseUint(strings.TrimSuffix(r.PathValue("seq"), ".ts"), 10, 64)
	if ring == nil || err != nil {
		http.NotFound(w, r)
		return
	}
	seg := ring.Segment(seq)
	if seg == nil {
		http.Error(w, "segment is no longer in memory", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "video/mp2t")
	if info := seg.Info(); info.State != "open" {
		w.Header().Set("Content-Length", strconv.FormatInt(info.Size, 10))
	}
	io.Copy(w, seg.Reader())
}

// live streams the camera from the newest keyframe in memory and then
// follows the stream as it arrives. Play with e.g. ffplay or VLC.
func (s *Server) live(w http.ResponseWriter, r *http.Request) {
	ring := s.n.Ring(r.PathValue("name"))
	if ring == nil {
		http.Error(w, "camera is not streaming on this node", http.StatusNotFound)
		return
	}
	cur, ok := ring.LiveStart()
	if !ok || !ring.Fresh(time.Now(), live.StaleAfter) {
		http.Error(w, live.ErrNotSending.Error(), http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "video/mp2t")
	w.Header().Set("Cache-Control", "no-store")
	fl, _ := w.(http.Flusher)
	s.n.Viewers.Add(1)
	defer s.n.Viewers.Add(-1)
	idle := time.NewTimer(30 * time.Second)
	defer idle.Stop()
	for {
		data, next, wait := ring.Read(cur)
		for _, d := range data {
			if _, err := w.Write(d); err != nil {
				return
			}
		}
		cur = next
		if wait == nil {
			continue
		}
		if fl != nil {
			fl.Flush()
		}
		idle.Reset(30 * time.Second)
		select {
		case <-r.Context().Done():
			return
		case <-idle.C:
			return // camera stopped sending
		case <-wait:
		}
	}
}

func (s *Server) getPool(w http.ResponseWriter, _ *http.Request) {
	b, err := s.n.RedactedPool().Marshal()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/yaml")
	w.Write(b)
}

// putPool replaces the pool; the change spreads to the whole mesh. It
// requires api.token, since it can point cameras and uploads anywhere.
func (s *Server) putPool(w http.ResponseWriter, r *http.Request) {
	if s.token == "" {
		http.Error(w, "set api.token to allow pool edits over the API", http.StatusForbidden)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	p, err := config.ParsePool(body)
	if err == nil {
		err = s.n.UpdatePool(p)
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, map[string]any{"version": p.Version, "cameras": p.CameraNames()})
}

// meshPool serves the pool encrypted with the mesh key: only nodes that
// know the mesh secret can read it.
func (s *Server) meshPool(w http.ResponseWriter, _ *http.Request) {
	b, err := s.n.SealedPool()
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Write(b)
}

func (s *Server) metrics(w http.ResponseWriter, _ *http.Request) {
	st := s.n.Status()
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	p := func(name string, v any, labels ...string) {
		l := ""
		if len(labels) > 0 {
			l = "{" + strings.Join(labels, ",") + "}"
		}
		fmt.Fprintf(w, "aerie_%s%s %v\n", name, l, v)
	}
	p("memory_budget_bytes", st.Memory.Budget)
	p("memory_used_bytes", st.Memory.Used)
	p("memory_min_bytes", st.Memory.Min)
	p("memory_pressure", b2i(st.Memory.Pressure))
	p("system_memory_available_bytes", st.Memory.SystemAvail)
	p("evicted_hot_window_segments_total", st.Buffer.EvictedUploaded)
	p("evicted_before_upload_segments_total", st.Buffer.EvictedPending)
	p("upload_queue_segments", st.Upload.Queued)
	p("uploaded_segments_total", st.Upload.Uploaded)
	p("uploaded_bytes_total", st.Upload.Bytes)
	p("upload_failures_total", st.Upload.Failures)
	if st.Mesh != nil {
		p("mesh_members", len(st.Mesh.Members))
	}
	for _, c := range st.Cameras {
		cam := `camera="` + c.Name + `"`
		p("camera_running_here", b2i(c.Here), cam)
		if c.Buffer != nil {
			p("camera_memory_bytes", c.Buffer.MemoryBytes, cam)
			p("camera_pending_bytes", c.Buffer.PendingBytes, cam)
			p("camera_bytes_in_total", c.Buffer.BytesIn, cam)
			p("camera_dropped_segments_total", c.Buffer.SegmentsDropped, cam)
		}
		if c.Runtime != nil {
			p("camera_restarts_total", c.Runtime.Restarts, cam)
		}
	}
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}
