package api

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"aerie/internal/live"
	"aerie/internal/nvr"
	"aerie/web"
)

const (
	// apiVersion is the version of the API that the web UI expects.
	apiVersion    = "0.16.3"
	sessionCookie = "aerie_session"
	sessionLength = 24 * time.Hour
	maxTranscodes = 6
)

// nvrAPI serves the extended HTTP and websocket API. See
// docs/FEATURES.md for the feature status.
type nvrAPI struct {
	s       *Server
	base    *nvr.Config // as the file has it; see conf
	ui      fs.FS
	log     *slog.Logger
	started time.Time
	ffmpeg  string

	transcodes chan struct{}
	clips      *clipCache[*live.Clip] // parsed recordings shared by the segments cut from them
	extended   bool                   // the extended NVR API is on as well

	confMu sync.Mutex
	seen   string // the pool that cur was made for
	cur    *nvr.Config

	mu       sync.Mutex
	history  []map[string]any
	failures []time.Time
}

// EnableAerie adds Aerie's own pages and their API. Call it before serving.
// It needs no nvr.config: everything it adds is Aerie's own.
func (s *Server) EnableAerie(log *slog.Logger) *nvrAPI {
	if s.nvr != nil {
		return s.nvr
	}
	a := &nvrAPI{s: s, base: &nvr.Config{Cameras: []string{}}, log: log, started: time.Now(), transcodes: make(chan struct{}, maxTranscodes),
		clips: newClipCache[*live.Clip](clipCacheLimit, (*live.Clip).Size)}
	a.ffmpeg, _ = exec.LookPath(s.n.Config().Node.FFmpegPath)
	s.nvr = a
	for _, route := range []struct {
		pattern string
		h       http.HandlerFunc
	}{
		{"GET /api/aerie/retention", a.getRetention},
		{"PUT /api/aerie/retention", a.putRetention},
		{"POST /api/aerie/retention/preview", a.previewRetention},
		{"GET /api/aerie/overview", a.overview},
		{"GET /api/aerie/wifi", a.getWiFi},
		{"POST /api/aerie/wifi", a.postWiFi},
		{"GET /api/aerie/settings", a.getSettings},
		{"PUT /api/aerie/settings/storage", a.putStorage},
		{"PUT /api/aerie/settings/memory", a.putMemory},
		{"PUT /api/aerie/settings/alerts", a.putAlerts},
		{"POST /api/aerie/settings/alerts/test", a.testAlerts},
		{"PUT /api/aerie/settings/recording", a.putRecording},
		{"PUT /api/aerie/settings/files", a.putFiles},
		{"PUT /api/aerie/settings/upload-limits", a.putUploadLimits},
		{"PUT /api/aerie/settings/extras", a.putExtras},
		{"GET /api/aerie/gpu", a.getGPU},
		{"PUT /api/aerie/settings/gpu", a.putGPU},
		{"GET /api/aerie/faces", a.listFaces},
		{"POST /api/aerie/faces", a.enrollFace},
		{"GET /api/aerie/faces/{id}", a.getFace},
		{"PUT /api/aerie/faces/{id}", a.renameFace},
		{"DELETE /api/aerie/faces/{id}", a.deleteFace},
		{"GET /api/aerie/faces/{id}/thumbnail.jpg", a.faceThumbnail},
		{"GET /api/aerie/people", a.getPeople},
		{"GET /api/aerie/discovery", a.getDiscovery},
		{"POST /api/aerie/discovery", a.postDiscovery},
		{"GET /api/aerie/workflows", a.getWorkflows},
		{"PUT /api/aerie/workflows", a.putWorkflows},
		{"POST /api/aerie/workflows/{id}/run", a.testWorkflow},
		{"GET /api/aerie/talk", a.getTalk},
		{"POST /api/aerie/talk/{camera}", a.postTalk},
		{"GET /api/aerie/talk/{camera}/ws", a.talk},
		{"GET /api/aerie/say", a.getSay},
		{"POST /api/aerie/say/{camera}", a.postSay},
		{"GET /api/aerie/onvif/{camera}", a.getONVIF},
		{"GET /api/aerie/ptz/{camera}", a.getPTZ},
		{"POST /api/aerie/ptz/{camera}", a.postPTZ},
		{"POST /api/aerie/cameras", a.addCamera},
		{"PUT /api/aerie/cameras/{name}", a.renameCamera},
		{"PUT /api/aerie/settings/cameras", a.putCameras},
		{"GET /api/aerie/cameras/keys", a.cameraKeys},
		{"PUT /api/aerie/cameras/{name}/key", a.putCameraKey},
		{"DELETE /api/aerie/cameras/{name}/key", a.deleteCameraKey},
		{"POST /api/aerie/config/yaml", a.writeConfigYAML},
		{"GET /api/aerie/backups", a.listBackups},
		{"POST /api/aerie/backups", a.createBackup},
		{"POST /api/aerie/backups/{id}/restore", a.restoreBackup},
		{"DELETE /api/aerie/backups/{id}", a.deleteBackup},
		{"GET /api/events", a.listEvents},
		{"GET /api/events/summary", a.eventSummary},
		{"GET /api/sub_labels", a.subLabels},
		{"GET /api/events/{id}", a.getEvent},
		{"GET /api/events/{id}/thumbnail.jpg", a.eventThumbnail},
		{"GET /api/events/{id}/snapshot.jpg", a.eventSnapshot},
		{"GET /api/events/{id}/clip.mp4", a.eventClip},
		{"DELETE /api/events/{id}", a.deleteEvent},
		{"GET /live/mse/api/ws", a.mse},
		// The old addresses of pages that are now part of the app.
		{"GET /aerie/settings", a.appPage("/settings")},
		{"GET /aerie/mesh", a.appPage("/mesh")},
		{"GET /aerie/storage", func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "/aerie/#/settings?tab=storage", http.StatusFound) // the React Settings tab
		}},
		{"GET /aerie/menu.js", a.asset(web.MenuScript, "text/javascript; charset=utf-8")},
		{"GET /aerie/logo.svg", a.asset(web.Logo, "image/svg+xml")},
	} {
		// The settings API and the pages need a sign in; static files do not.
		if strings.HasPrefix(route.pattern, "GET /aerie/") || strings.HasPrefix(route.pattern, "POST /aerie") {
			s.mux.HandleFunc(route.pattern, route.h)
		} else {
			s.mux.HandleFunc(route.pattern, s.auth(route.h))
		}
	}
	// Sign in and out belong to Aerie itself, so a standalone node with an API
	// token can sign in too, not only a node with a configured ui_dir.
	s.mux.HandleFunc("POST /api/login", a.login)
	s.mux.HandleFunc("GET /api/logout", a.logout)
	s.mux.HandleFunc("GET /login", a.loginPage)
	// Read-only node facts work without nvr.config too, so the Settings
	// read-only views show real values on a standalone node. /api/config
	// carries no camera configuration there and answers with an honest JSON
	// 404 instead of the mux's raw plain-text 404.
	for _, route := range []struct {
		pattern string
		h       http.HandlerFunc
	}{
		{"GET /api/version", a.version},
		{"GET /api/profile", a.profile},
		{"GET /api/users", a.users},
		{"GET /api/labels", a.labels},
		{"GET /api/config", a.configDoc},
	} {
		s.mux.HandleFunc(route.pattern, s.auth(route.h))
	}
	s.mux.HandleFunc("GET /aerie", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/aerie/", http.StatusFound)
	})
	// The TypeScript app: static files under /aerie/, index.html at its root.
	if dist, err := fs.Sub(web.Dist, "dist"); err == nil {
		mountUI(s.mux, dist)
	}
	return a
}

// mountUI serves the built TypeScript app under /aerie/. A checkout where the
// UI has not been built yet only has a placeholder in dist, so say how to
// build it instead of serving an empty directory. Responses carry the same
// cache and frame policy as the static UI handler.
func mountUI(mux *http.ServeMux, dist fs.FS) {
	if _, err := fs.Stat(dist, "index.html"); err != nil {
		mux.HandleFunc("GET /aerie/", func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "The web UI is not built. Run make web and rebuild.", http.StatusServiceUnavailable)
		})
		return
	}
	files := http.FileServerFS(dist)
	mux.Handle("GET /aerie/", http.StripPrefix("/aerie/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		switch {
		case p == "" || p == "index.html":
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		case strings.HasPrefix(p, "assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		default:
			w.Header().Set("Cache-Control", "no-cache")
		}
		// FileServer drops Cache-Control on its own 404s, so answer a missing
		// file here to keep the no-cache policy on every non-hashed path.
		if p != "" {
			if _, err := fs.Stat(dist, p); err != nil {
				w.Header().Set("Cache-Control", "no-cache")
				http.NotFound(w, r)
				return
			}
		}
		files.ServeHTTP(w, r)
	})))
}

// EnableNVR adds the extended NVR API, and the static web UI if uiDir is set.
// Call it before serving.
func (s *Server) EnableNVR(cfg *nvr.Config, uiDir string, log *slog.Logger) {
	a := s.EnableAerie(log)
	a.base, a.extended = cfg, true
	a.confMu.Lock()
	a.cur = nil // the cached configuration was built without the NVR config file
	a.confMu.Unlock()
	s.mux.HandleFunc("/api/", s.auth(a.api))
	s.mux.HandleFunc("GET /api/preview/{camera}/start/{start}/end/{end}", s.auth(a.previews))
	s.mux.HandleFunc("GET /api/preview/{name}/thumbnail.webp", s.auth(a.previewAt))
	s.mux.HandleFunc("GET /vod/{camera}/{rest...}", s.auth(a.vod))
	s.mux.HandleFunc("GET /ws", s.auth(a.events))
	s.mux.HandleFunc("GET /live/jsmpeg/{camera}", s.auth(a.jsmpeg))
	if uiDir != "" {
		a.ui = os.DirFS(uiDir)
		s.mux.HandleFunc("/", a.static)
	}
}

// conf is the configuration with the cameras that were added while running.
func (a *nvrAPI) conf() *nvr.Config {
	pool := a.s.n.Pool()
	urls := map[string]string{}
	var key strings.Builder
	for _, name := range pool.CameraNames() {
		urls[name] = pool.Cameras[name].URL
		key.WriteString(name + " " + urls[name] + "\n")
	}
	a.confMu.Lock()
	defer a.confMu.Unlock()
	if a.cur == nil || a.seen != key.String() {
		a.seen, a.cur = key.String(), a.base.With(urls)
	}
	return a.cur
}

// --- Sign in ------------------------------------------------------------------

// sign makes a session value that is only valid until exp and only for this
// API token, so nothing has to be stored.
func (s *Server) sign(exp int64) string {
	e := strconv.FormatInt(exp, 10)
	m := hmac.New(sha256.New, []byte(s.token))
	m.Write([]byte("aerie session " + e))
	return e + "." + hex.EncodeToString(m.Sum(nil))
}

func (s *Server) session(r *http.Request) bool {
	c, err := r.Cookie(sessionCookie)
	if r.TLS != nil {
		if secure, secureErr := r.Cookie(sessionCookie + "_tls"); secureErr == nil {
			c, err = secure, nil
		}
	}
	if err != nil || s.token == "" {
		return false
	}
	e, _, _ := strings.Cut(c.Value, ".")
	exp, err := strconv.ParseInt(e, 10, 64)
	return err == nil && time.Now().Unix() < exp && hmac.Equal([]byte(c.Value), []byte(s.sign(exp)))
}

// login takes the API token as the password of the user "admin".
func (a *nvrAPI) login(w http.ResponseWriter, r *http.Request) {
	var body struct{ User, Password string }
	if json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body) != nil {
		fail(w, http.StatusBadRequest, "Invalid request")
		return
	}
	a.mu.Lock()
	for len(a.failures) > 0 && time.Since(a.failures[0]) > time.Minute {
		a.failures = a.failures[1:]
	}
	limited := len(a.failures) >= 10
	a.mu.Unlock()
	if limited {
		fail(w, http.StatusTooManyRequests, "Too many attempts")
		return
	}
	if body.User != "admin" || subtle.ConstantTimeCompare([]byte(body.Password), []byte(a.s.token)) != 1 {
		a.mu.Lock()
		a.failures = append(a.failures, time.Now())
		a.mu.Unlock()
		fail(w, http.StatusUnauthorized, "Login failed")
		return
	}
	a.cookie(w, r, a.s.sign(time.Now().Add(sessionLength).Unix()), int(sessionLength.Seconds()))
}

func (a *nvrAPI) logout(w http.ResponseWriter, r *http.Request) {
	a.cookie(w, r, "", -1)
	http.Redirect(w, r, "/login", http.StatusSeeOther)
}

func (a *nvrAPI) cookie(w http.ResponseWriter, r *http.Request, v string, age int) {
	// HTTPS has a cookie of its own: a Secure one under the same name would
	// keep a later sign-in over plain HTTP from being stored.
	name := sessionCookie
	if r.TLS != nil {
		name = sessionCookie + "_tls"
	}
	http.SetCookie(w, &http.Cookie{Name: name, Value: v, Path: "/", MaxAge: age, HttpOnly: true,
		Secure: r.TLS != nil, SameSite: http.SameSiteStrictMode})
}

// loginPage serves the login page from ui_dir when it has one (so a node with
// a static UI directory keeps its own sign-in page), and Aerie's own page otherwise.
func (a *nvrAPI) loginPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	if a.ui != nil {
		if b, err := fs.ReadFile(a.ui, "login.html"); err == nil {
			// The build leaves a placeholder for the path it is served under.
			b = bytes.ReplaceAll(b, []byte("/BASE_PATH/"), []byte("/"))
			b = bytes.ReplaceAll(b, []byte("/BASE_PATH"), nil)
			w.Write(b)
			return
		}
	}
	// Aerie's own is a page of the app, whose assets load without a session.
	b, err := fs.ReadFile(web.Dist, "dist/index.html")
	if err != nil {
		http.Error(w, "The web UI is not built. Run make web and rebuild.", http.StatusServiceUnavailable)
		return
	}
	w.Write(b)
}

// --- Web UI -------------------------------------------------------------------

func (a *nvrAPI) static(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if path.Ext(name) == "" { // a page of the single page app
		if name = "index.html"; r.URL.Path == "/login" {
			name = "login.html"
		} else if a.s.token != "" && !a.s.session(r) {
			http.Redirect(w, r, "/login", http.StatusFound)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	} else if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	b, err := fs.ReadFile(a.ui, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	switch path.Ext(name) {
	case ".html", ".js", ".css", ".webmanifest":
		// The build leaves a placeholder for the path it is served under.
		b = bytes.ReplaceAll(b, []byte("/BASE_PATH/"), []byte("/"))
		b = bytes.ReplaceAll(b, []byte("/BASE_PATH"), nil)
	}
	if name == "index.html" {
		b = bytes.Replace(b, []byte("</body>"), []byte(`<script src="/aerie/menu.js" defer></script></body>`), 1)
	}
	if path.Ext(name) == ".webmanifest" {
		w.Header().Set("Content-Type", "application/manifest+json")
	}
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(b))
}

// --- API ----------------------------------------------------------------------

func fail(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]any{"success": false, "message": msg})
}

// emptyLists and emptyObjects answer queries about things Aerie does not
// produce yet (tracked objects, reviews, exports): truthfully, there are none.
var emptyLists = map[string]bool{"events/explore": true, "events/search": true,
	"event_ids": true, "timeline": true, "review": true, "review_ids": true,
	"exports": true, "recognized_license_plates": true}

var emptyObjects = map[string]bool{"faces": true, "timeline/hourly": true}

func (a *nvrAPI) version(w http.ResponseWriter, _ *http.Request) {
	io.WriteString(w, apiVersion+"-aerie")
}

func (a *nvrAPI) profile(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]string{"username": "admin", "role": "admin"})
}

func (a *nvrAPI) users(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, []map[string]string{{"username": "admin", "role": "admin"}})
}

func (a *nvrAPI) labels(w http.ResponseWriter, _ *http.Request) { writeJSON(w, a.conf().Labels()) }

func (a *nvrAPI) configDoc(w http.ResponseWriter, _ *http.Request) {
	if !a.extended {
		fail(w, http.StatusNotFound, "This node has no nvr.config, so there is no camera configuration to read.")
		return
	}
	writeJSON(w, a.conf().Document())
}

func (a *nvrAPI) api(w http.ResponseWriter, r *http.Request) {
	p := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api"), "/")
	if r.Method != http.MethodGet {
		fail(w, http.StatusNotImplemented, "Aerie does not support this yet")
		return
	}
	switch {
	case p == "version":
		a.version(w, r)
		return
	case p == "profile":
		a.profile(w, r)
		return
	case p == "users":
		a.users(w, r)
		return
	case p == "config":
		a.configDoc(w, r)
		return
	case p == "config/raw":
		writeJSON(w, a.conf().Raw())
		return
	case p == "stats/history":
		a.mu.Lock()
		h := append([]map[string]any{}, a.history...)
		a.mu.Unlock()
		writeJSON(w, h)
		return
	case p == "labels":
		a.labels(w, r)
		return
	case p == "recordings/summary":
		a.recordingDays(w, r)
		return
	case p == "review/activity/motion":
		a.motionActivity(w, r)
		return
	case p == "recordings/storage":
		writeJSON(w, a.storage())
		return
	case p == "review/summary":
		writeJSON(w, map[string]any{"last24Hours": map[string]int{
			"reviewed_alert": 0, "reviewed_detection": 0, "total_alert": 0, "total_detection": 0}})
		return
	case emptyLists[p], strings.HasPrefix(p, "preview/"):
		writeJSON(w, []any{})
		return
	case emptyObjects[p]:
		writeJSON(w, map[string]any{})
		return
	case strings.HasPrefix(p, "logs/"):
		writeJSON(w, map[string]any{"lines": []string{"Aerie logs to its standard error; see docker logs."}, "totalLines": 1})
		return
	case strings.HasPrefix(p, "go2rtc/streams/"):
		if name := strings.TrimPrefix(p, "go2rtc/streams/"); a.conf().Known(name) {
			medias := []string{"video, recvonly"}
			if a.s.n.Pool().Cameras[name].Audio {
				medias = append(medias, "audio, recvonly")
			}
			writeJSON(w, map[string]any{"producers": []any{map[string]any{"medias": medias}}, "consumers": []any{}})
			return
		}
	}
	if cam, rest, ok := strings.Cut(p, "/"); ok && a.conf().Known(cam) {
		switch rest {
		case "latest.jpg", "latest.webp", "latest.png", "latest.jpeg":
			r.SetPathValue("name", cam)
			a.s.latest(w, r) // always JPEG, which browsers go by
			return
		case "recordings":
			a.recordings(w, r, cam)
			return
		case "recordings/summary":
			a.recordingHours(w, r, cam)
			return
		case "ptz/info":
			writeJSON(w, map[string]any{})
			return
		}
		if at, ok := strings.CutPrefix(rest, "recordings/"); ok {
			if at, ext, ok := strings.Cut(at, "/snapshot."); ok && ext != "" {
				a.recordingStill(w, r, cam, at)
				return
			}
		}
		if span, ok := strings.CutSuffix(rest, "/clip.mp4"); ok {
			a.clip(w, r, cam, span)
			return
		}
	}
	fail(w, http.StatusNotImplemented, "Aerie does not support this yet")
}

const mb = 1 << 20

func (a *nvrAPI) stats() map[string]any {
	st := a.s.n.Status()
	cams := map[string]any{}
	// Cameras that another node records have no figures here.
	for _, n := range a.conf().Cameras {
		cams[n] = map[string]any{"camera_fps": 0.0, "process_fps": 0.0, "skipped_fps": 0.0, "detection_fps": 0.0,
			"detection_enabled": false, "pid": 0, "capture_pid": 0, "ffmpeg_pid": 0, "audio_rms": 0.0, "audio_dBFS": 0.0}
	}
	for _, c := range st.Cameras {
		if m, ok := cams[c.Name].(map[string]any); ok && c.Runtime != nil {
			m["camera_fps"] = c.Runtime.FPS
			m["process_fps"] = a.s.n.Motion().FPS(c.Name)
		}
	}
	ram := map[string]any{"total": float64(st.Memory.Budget) / mb, "used": float64(st.Memory.Used) / mb,
		"free": float64(st.Memory.Budget-st.Memory.Used) / mb, "mount_type": "memory"}
	arc := st.Archive
	stored := map[string]any{"total": float64(arc.Bytes) / mb, "used": float64(arc.Bytes) / mb, "free": 0.0, "mount_type": st.Upload.Sink}
	if arc.QuotaTotal > 0 {
		stored["total"], stored["used"] = float64(arc.QuotaTotal)/mb, float64(arc.QuotaUsed)/mb
		stored["free"] = float64(arc.QuotaTotal-arc.QuotaUsed) / mb
	}
	none := map[string]any{"total": 0.0, "used": 0.0, "free": 0.0, "mount_type": "none"}
	return map[string]any{
		"cameras": cams, "detectors": map[string]any{}, "detection_fps": 0.0, "embeddings": map[string]any{},
		"cpu_usages": map[string]any{}, "gpu_usages": map[string]any{}, "processes": map[string]any{},
		"bandwidth_usages": map[string]any{},
		"service": map[string]any{
			"uptime": int(time.Since(a.started).Seconds()), "version": apiVersion + "-aerie",
			"latest_version": "unknown", "temperatures": map[string]any{}, "last_updated": time.Now().Unix(),
			"storage": map[string]any{"/media/aerie/recordings": stored, "/media/aerie/clips": none, "/tmp/cache": ram, "/dev/shm": none},
		},
	}
}

func (a *nvrAPI) storage() map[string]any {
	st := a.s.n.Status()
	out := map[string]any{}
	for _, c := range st.Cameras {
		use := st.Archive.Cameras[c.Name]
		bandwidth := 0.0
		if c.Buffer != nil && c.Runtime != nil {
			bandwidth = float64(c.Buffer.BytesIn) / mb / max(time.Since(c.Runtime.Since).Hours(), 1.0/60)
		}
		total := max(st.Archive.QuotaTotal, st.Archive.Bytes, 1)
		out[c.Name] = map[string]any{"usage": float64(use.Bytes) / mb, "bandwidth": bandwidth,
			"usage_percent": float64(use.Bytes) / float64(total) * 100}
	}
	return out
}

// --- Websockets ---------------------------------------------------------------

// The default origin check only lets pages of this host connect.
var upgrader = websocket.Upgrader{ReadBufferSize: 4096, WriteBufferSize: 64 << 10}

// events is the topic socket: the UI asks for state, the server pushes it.
func (a *nvrAPI) events(w http.ResponseWriter, r *http.Request) {
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	ws.SetReadLimit(64 << 10)
	var mu sync.Mutex
	send := func(topic string, payload any) error {
		text, ok := payload.(string)
		if !ok {
			b, _ := json.Marshal(payload)
			text = string(b)
		}
		mu.Lock()
		defer mu.Unlock()
		ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
		return ws.WriteJSON(map[string]any{"topic": topic, "payload": text})
	}
	moves, unsubscribe := a.s.n.Motion().Subscribe()
	defer unsubscribe()
	found, unsubscribeEvents := a.s.n.Events().Subscribe()
	defer unsubscribeEvents()
	done := make(chan struct{})
	defer close(done)
	go func() {
		for {
			select {
			case <-done:
				return
			case e := <-moves:
				state := "OFF"
				if e.Active {
					state = "ON"
				}
				if a.conf().Known(e.Camera) && send(e.Camera+"/motion", state) != nil {
					return
				}
			}
		}
	}()
	go func() {
		for {
			select {
			case <-done:
				return
			case m := <-found:
				if send("events", m) != nil {
					return
				}
			}
		}
	}()
	go func() {
		t := time.NewTicker(10 * time.Second)
		defer t.Stop()
		for {
			if send("stats", a.stats()) != nil {
				return
			}
			select {
			case <-done:
				return
			case <-t.C:
			}
		}
	}()
	for {
		var m struct {
			Topic   string `json:"topic"`
			Payload any    `json:"payload"`
		}
		_, b, err := ws.ReadMessage()
		if err != nil {
			return
		}
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		switch m.Topic {
		case "onConnect":
			activity := map[string]any{}
			for _, n := range a.conf().Cameras {
				activity[n] = map[string]any{"config": a.conf().TopicState(n), "motion": a.s.n.Motion().Active(n), "objects": []any{}}
			}
			send("camera_activity", activity)
			send("model_state", map[string]any{})
			send("embeddings_reindex_progress", map[string]any{})
		case "modelState":
			send("model_state", map[string]any{})
		case "embeddingsReindexProgress":
			send("embeddings_reindex_progress", map[string]any{})
		default:
			a.log.Warn("ui command not supported yet", "topic", m.Topic)
		}
	}
}

func (a *nvrAPI) mse(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("src")
	ring := a.s.n.Ring(name)
	if ring == nil {
		fail(w, http.StatusNotFound, "camera is not streaming on this node")
		return
	}
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	a.s.n.Viewers.Add(1)
	defer a.s.n.Viewers.Add(-1)
	a.log.Debug("live view ended", "camera", name, "reason", live.MSE(r.Context(), ws, ring))
}

func (a *nvrAPI) jsmpeg(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("camera")
	ring := a.s.n.Ring(name)
	if ring == nil || a.ffmpeg == "" {
		fail(w, http.StatusNotFound, "camera cannot be transcoded on this node")
		return
	}
	select {
	case a.transcodes <- struct{}{}:
		defer func() { <-a.transcodes }()
	default:
		fail(w, http.StatusServiceUnavailable, "too many transcoded live views")
		return
	}
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	a.s.n.Viewers.Add(1)
	defer a.s.n.Viewers.Add(-1)
	width, height := a.conf().DetectSize(name)
	a.log.Debug("transcoded live view ended", "camera", name, "reason", live.JSMpeg(r.Context(), ws, ring, a.ffmpeg, a.s.n.GPU(), width, height))
}

// record keeps stats for the system page's graphs.
func (a *nvrAPI) record(stop <-chan struct{}) {
	t := time.NewTicker(15 * time.Second)
	defer t.Stop()
	for {
		a.mu.Lock()
		if a.history = append(a.history, a.stats()); len(a.history) > 100 {
			a.history = a.history[1:]
		}
		a.mu.Unlock()
		select {
		case <-stop:
			return
		case <-t.C:
		}
	}
}
