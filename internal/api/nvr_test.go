package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/node"
	"aerie/internal/nvr"
)

func TestNVR(t *testing.T) {
	ui := t.TempDir()
	os.WriteFile(filepath.Join(ui, "index.html"), []byte(`app src="/BASE_PATH/assets/a.js"</body>`), 0o644)
	os.WriteFile(filepath.Join(ui, "login.html"), []byte("sign in"), 0o644)
	fc, err := nvr.Parse([]byte("cameras: {yard: {ffmpeg: {inputs: [{path: 'rtsp://u:pw@192.0.2.1/a', roles: [record]}]}}}"))
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.DiscardHandler)
	cfg, err := config.Parse([]byte("node: {id: n}\napi: {token: s3cret}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableNVR(fc, ui, log)

	do := func(method, path, body string, c *http.Cookie) *http.Response {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if c != nil {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		return w.Result()
	}
	text := func(r *http.Response) string { b, _ := io.ReadAll(r.Body); return string(b) }

	if r := do("GET", "/", "", nil); r.StatusCode != 302 || r.Header.Get("Location") != "/login" {
		t.Fatalf("signed out page: %d", r.StatusCode)
	}
	if r := do("GET", "/login", "", nil); text(r) != "sign in" {
		t.Fatal("no login page")
	}
	if r := do("GET", "/aerie/logo.svg", "", nil); r.StatusCode != 200 || r.Header.Get("Content-Type") != "image/svg+xml" || !strings.Contains(text(r), "<svg") {
		t.Fatalf("logo: %d %s", r.StatusCode, r.Header.Get("Content-Type"))
	}
	for _, p := range []string{"/api/config", "/api/stats", "/api/yard/latest.jpg", "/api/aerie/retention", "/ws", "/live/mse/api/ws?src=yard", "/live/jsmpeg/yard"} {
		if r := do("GET", p, "", nil); r.StatusCode != 401 {
			t.Errorf("%s without a session: %d", p, r.StatusCode)
		}
		if r := do("GET", p, "", &http.Cookie{Name: sessionCookie, Value: "99999999999.00"}); r.StatusCode != 401 {
			t.Errorf("%s with a forged session: %d", p, r.StatusCode)
		}
	}
	if r := do("POST", "/api/login", `{"user":"admin","password":"wrong"}`, nil); r.StatusCode != 401 {
		t.Fatalf("wrong password: %d", r.StatusCode)
	}
	r := do("POST", "/api/login", `{"user":"admin","password":"s3cret"}`, nil)
	if r.StatusCode != 200 || len(r.Cookies()) != 1 {
		t.Fatalf("login: %d", r.StatusCode)
	}
	c := r.Cookies()[0]
	if !c.HttpOnly || strings.Contains(c.Value, "s3cret") {
		t.Fatalf("cookie %v", c)
	}
	if got := text(do("GET", "/review", "", c)); got != `app src="/assets/a.js"<script src="/aerie/menu.js" defer></script></body>` {
		t.Fatalf("page: %q", got)
	}
	body := text(do("GET", "/api/config", "", c))
	if strings.Contains(body, "pw@") || !json.Valid([]byte(body)) {
		t.Fatal("bad /api/config")
	}
	if r := do("DELETE", "/api/events/x", "", c); r.StatusCode != 404 {
		t.Fatalf("unknown event: %d", r.StatusCode)
	}
	for _, p := range []string{"/api/events", "/api/events/summary"} {
		if r := do("GET", p, "", c); r.StatusCode != 200 {
			t.Fatalf("%s: %d %s", p, r.StatusCode, text(r))
		}
	}
	if r := do("GET", "/api/events/nope", "", c); r.StatusCode != 404 {
		t.Fatalf("unknown event: %d", r.StatusCode)
	}
	redirect := do("GET", "/aerie/storage", "", nil)
	if redirect.StatusCode != 302 || redirect.Header.Get("Location") != "/aerie/#/settings?tab=storage" {
		t.Fatalf("settings redirect without a session: %d %q", redirect.StatusCode, redirect.Header.Get("Location"))
	}
	// The old static pages are app routes now: sign in first when needed,
	// then keep the query on the way into the hash route.
	for _, tc := range []struct{ path, signedIn, signedOut string }{
		{"/aerie/settings", "/aerie/#/settings", "/login?next=%2Faerie%2Fsettings"},
		{"/aerie/settings?tab=memory", "/aerie/#/settings?tab=memory", "/login?next=%2Faerie%2Fsettings%3Ftab%3Dmemory"},
		{"/aerie/mesh", "/aerie/#/mesh", "/login?next=%2Faerie%2Fmesh"},
		{"/aerie/mesh?node=yard", "/aerie/#/mesh?node=yard", "/login?next=%2Faerie%2Fmesh%3Fnode%3Dyard"},
	} {
		if r := do("GET", tc.path, "", nil); r.StatusCode != 302 || r.Header.Get("Location") != tc.signedOut {
			t.Errorf("%s without a session: %d %q, want %q", tc.path, r.StatusCode, r.Header.Get("Location"), tc.signedOut)
		}
		if r := do("GET", tc.path, "", c); r.StatusCode != 302 || r.Header.Get("Location") != tc.signedIn {
			t.Errorf("%s with a session: %d %q, want %q", tc.path, r.StatusCode, r.Header.Get("Location"), tc.signedIn)
		}
	}
	for _, m := range []struct{ method, path string }{{"PUT", "/api/aerie/retention"}, {"POST", "/api/aerie/retention/preview"}} {
		if r := do(m.method, m.path, `{}`, nil); r.StatusCode != 401 {
			t.Fatalf("%s without a session: %d", m.path, r.StatusCode)
		}
		if r := do(m.method, m.path, `{}`, c); r.StatusCode != 415 {
			t.Fatalf("%s from a plain form: %d", m.path, r.StatusCode)
		}
	}
	// Detection and events can be switched off to save CPU, and the page sees it.
	req := httptest.NewRequest("PUT", "/api/aerie/settings/extras", strings.NewReader(`{"motion":true,"detection":false,"events":true}`))
	req.AddCookie(c)
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("put extras: %d %s", w.Code, w.Body.String())
	}
	if n.DetectionOn() || !n.MotionOn() || !n.EventsOn() {
		t.Fatalf("extras: motion %v detection %v events %v", n.MotionOn(), n.DetectionOn(), n.EventsOn())
	}
	if body := text(do("GET", "/api/aerie/settings", "", c)); !strings.Contains(body, `"detection": false`) || !strings.Contains(body, `"motion": true`) {
		t.Fatalf("settings do not show extras: %s", body)
	}

	for range 12 {
		r = do("POST", "/api/login", `{"user":"admin","password":"wrong"}`, nil)
	}
	if r.StatusCode != 429 {
		t.Fatalf("no rate limit: %d", r.StatusCode)
	}
}

// Aerie's own pages and API work without an nvr.config; only the extended
// NVR API is added by EnableNVR.
func TestAeriePagesWithoutNVR(t *testing.T) {
	cfg, err := config.Parse([]byte("node: {id: n}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	get := func(path string) *http.Response {
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w.Result()
	}
	for _, p := range []string{"/aerie/", "/aerie/logo.svg",
		"/api/health", "/api/aerie/overview", "/api/aerie/settings", "/api/events"} {
		if r := get(p); r.StatusCode != 200 {
			t.Errorf("%s: %d", p, r.StatusCode)
		}
	}
	// The old settings and mesh pages are routes in the app now, and the
	// static stylesheet went with them.
	for p, want := range map[string]string{
		"/aerie/settings":            "/aerie/#/settings",
		"/aerie/settings?tab=memory": "/aerie/#/settings?tab=memory",
		"/aerie/mesh":                "/aerie/#/mesh",
	} {
		if r := get(p); r.StatusCode != http.StatusFound || r.Header.Get("Location") != want {
			t.Errorf("%s: %d %q, want 302 %q", p, r.StatusCode, r.Header.Get("Location"), want)
		}
	}
	if r := get("/aerie/style.css"); r.StatusCode != http.StatusNotFound {
		t.Errorf("style.css: %d, want 404", r.StatusCode)
	}
	// The read-only node facts are served without nvr.config,
	// so the Settings read-only views work on a standalone node.
	for p, want := range map[string]string{
		"/api/version": "0.16.3-aerie",
		"/api/profile": `"username": "admin"`,
		"/api/users":   `"role": "admin"`,
		"/api/labels":  `[]`,
	} {
		r := get(p)
		body, _ := io.ReadAll(r.Body)
		if r.StatusCode != 200 || !strings.Contains(string(body), want) {
			t.Errorf("%s: %d %q, want %q", p, r.StatusCode, body, want)
		}
	}
	// The camera configuration is NVR-only; standalone says so in JSON
	// instead of the mux's raw plain-text 404.
	if r := get("/api/config"); r.StatusCode != 404 || !strings.Contains(r.Header.Get("Content-Type"), "application/json") {
		t.Errorf("config without EnableNVR: %d %q", r.StatusCode, r.Header.Get("Content-Type"))
	} else if b, _ := io.ReadAll(r.Body); !strings.Contains(string(b), "nvr.config") {
		t.Errorf("config 404 body: %q", b)
	}
	if r := get("/api/config/raw"); r.StatusCode != 404 {
		t.Errorf("raw config without EnableNVR: %d", r.StatusCode)
	}
	if r := get("/api/stats"); r.StatusCode != 200 || !strings.Contains(func() string { b, _ := io.ReadAll(r.Body); return string(b) }(), `"node"`) {
		t.Errorf("stats is not Aerie's own: %d", r.StatusCode)
	}
	// And the extended API still answers when it comes back with EnableNVR.
	fc, err := nvr.Parse([]byte("cameras: {yard: {ffmpeg: {inputs: [{path: 'rtsp://192.0.2.1/a', roles: [record]}]}}}"))
	if err != nil {
		t.Fatal(err)
	}
	s.EnableNVR(fc, "", slog.New(slog.DiscardHandler))
	for _, p := range []string{"/api/version", "/api/config", "/api/users", "/api/profile", "/api/labels"} {
		if r := get(p); r.StatusCode != 200 {
			t.Errorf("%s after EnableNVR: %d", p, r.StatusCode)
		}
	}
	if r := get("/api/config"); !strings.Contains(func() string { b, _ := io.ReadAll(r.Body); return string(b) }(), `"yard"`) {
		t.Errorf("config after EnableNVR does not include the configured camera: %d", r.StatusCode)
	}
}
