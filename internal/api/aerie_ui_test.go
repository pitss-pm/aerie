package api

import (
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"aerie/internal/config"
	"aerie/internal/node"
	"aerie/internal/nvr"
	"aerie/web"
)

// newTestAPI builds a server for a node with no API token, so requests need
// no session.
func newTestAPI(t *testing.T) *Server {
	t.Helper()
	cfg, err := config.Parse([]byte("node: {id: n}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return New(n)
}

func getPath(s *Server, path string) *http.Response {
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
	return w.Result()
}

func readBody(t *testing.T, r *http.Response) string {
	t.Helper()
	b, err := io.ReadAll(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// The built TypeScript app is served under /aerie/: the Vite index at its
// root, its hashed assets, and nothing else.
func TestBuiltUIServed(t *testing.T) {
	s := newTestAPI(t)
	log := slog.New(slog.DiscardHandler)
	first := s.EnableAerie(log)
	// Enabling it again is what a second subsystem does; it must not
	// register the routes twice (which panics on the mux).
	if again := s.EnableAerie(log); again != first {
		t.Fatal("EnableAerie built a second API")
	}

	index, err := fs.ReadFile(web.Dist, "dist/index.html")
	if errors.Is(err, fs.ErrNotExist) {
		t.Skip("web/dist is not built; run make web")
	}
	if err != nil {
		t.Fatal(err)
	}
	r := getPath(s, "/aerie/")
	if r.StatusCode != http.StatusOK {
		t.Fatalf("/aerie/: %d", r.StatusCode)
	}
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("/aerie/ content type: %q", ct)
	}
	if cc, xfo := r.Header.Get("Cache-Control"), r.Header.Get("X-Frame-Options"); cc != "no-store" || xfo != "SAMEORIGIN" {
		t.Fatalf("/aerie/ headers: Cache-Control %q, X-Frame-Options %q", cc, xfo)
	}
	// The root serves the Vite index as it was built.
	if got := readBody(t, r); got != string(index) {
		t.Fatalf("/aerie/ body:\n%s\nwant:\n%s", got, index)
	}

	// index.html carries the same no-store/frame policy even when the file
	// server redirects it to ./.
	if r := getPath(s, "/aerie/index.html"); r.StatusCode != http.StatusOK && r.StatusCode != http.StatusMovedPermanently && r.StatusCode != http.StatusFound {
		t.Fatalf("/aerie/index.html: %d", r.StatusCode)
	} else if cc, xfo := r.Header.Get("Cache-Control"), r.Header.Get("X-Frame-Options"); cc != "no-store" || xfo != "SAMEORIGIN" {
		t.Fatalf("/aerie/index.html headers: Cache-Control %q, X-Frame-Options %q", cc, xfo)
	}

	// Every hashed asset of the build is served with its real type and the
	// immutable cache policy.
	assets, err := fs.ReadDir(web.Dist, "dist/assets")
	if err != nil || len(assets) == 0 {
		t.Fatalf("no built assets: %v", err)
	}
	for _, a := range assets {
		r := getPath(s, "/aerie/assets/"+a.Name())
		ct := r.Header.Get("Content-Type")
		ok := strings.Contains(ct, "javascript") || strings.Contains(ct, "css")
		if r.StatusCode != http.StatusOK || !ok {
			t.Errorf("/aerie/assets/%s: %d %q", a.Name(), r.StatusCode, ct)
		}
		if cc := r.Header.Get("Cache-Control"); cc != "public, max-age=31536000, immutable" {
			t.Errorf("/aerie/assets/%s Cache-Control: %q", a.Name(), cc)
		}
	}

	if r := getPath(s, "/aerie/file.js"); r.StatusCode != http.StatusNotFound || r.Header.Get("Cache-Control") != "no-cache" {
		t.Fatalf("unknown asset: %d Cache-Control %q", r.StatusCode, r.Header.Get("Cache-Control"))
	}
}

// A checkout with only the placeholder in web/dist says how to build the UI.
func TestUIMountWithoutBuild(t *testing.T) {
	dist, err := fs.Sub(fstest.MapFS{"dist/.gitkeep": {Data: []byte("placeholder")}}, "dist")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mountUI(mux, dist)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/aerie/", nil))
	if w.Code != http.StatusServiceUnavailable || !strings.Contains(w.Body.String(), "make web") {
		t.Fatalf("unbuilt UI: %d %q", w.Code, w.Body.String())
	}
}

// A standalone node (EnableAerie without the NVR API) with an API
// token can still sign in, reach its API with the session cookie, and sign out.
func TestStandaloneLogin(t *testing.T) {
	cfg, err := config.Parse([]byte("node: {id: n}\napi: {token: s3cret}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(slog.New(slog.DiscardHandler))

	do := func(method, path, body string, c *http.Cookie) *http.Response {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if c != nil {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		return w.Result()
	}

	// The sign in page is served without a session and is not cached. It is
	// the app's own page: the built index when web/dist has one, else a 503
	// that says how to build it.
	r := do("GET", "/login", "", nil)
	page := readBody(t, r)
	index, err := fs.ReadFile(web.Dist, "dist/index.html")
	switch {
	case errors.Is(err, fs.ErrNotExist):
		if r.StatusCode != http.StatusServiceUnavailable || !strings.Contains(page, "The web UI is not built") {
			t.Fatalf("standalone /login without a build: %d %q", r.StatusCode, page)
		}
	case err != nil:
		t.Fatal(err)
	default:
		if r.StatusCode != http.StatusOK || page != string(index) {
			t.Fatalf("standalone /login: %d %q", r.StatusCode, page)
		}
	}
	if r.Header.Get("Cache-Control") != "no-store" || r.Header.Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("/login headers: %q %q", r.Header.Get("Cache-Control"), r.Header.Get("X-Frame-Options"))
	}

	// The API needs the session cookie when a token is set.
	if r := do("GET", "/api/aerie/overview", "", nil); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("overview without a session: %d", r.StatusCode)
	}
	if r := do("POST", "/api/login", `{"user":"admin","password":"wrong"}`, nil); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong password: %d", r.StatusCode)
	}
	r = do("POST", "/api/login", `{"user":"admin","password":"s3cret"}`, nil)
	if r.StatusCode != http.StatusOK || len(r.Cookies()) != 1 {
		t.Fatalf("login: %d cookies=%d", r.StatusCode, len(r.Cookies()))
	}
	c := r.Cookies()[0]
	if !c.HttpOnly || c.Value == "" || strings.Contains(c.Value, "s3cret") {
		t.Fatalf("session cookie: %+v", c)
	}
	if r := do("GET", "/api/aerie/overview", "", c); r.StatusCode != http.StatusOK {
		t.Fatalf("overview with a session: %d", r.StatusCode)
	}
	if r := do("GET", "/aerie/mesh", "", nil); r.StatusCode != http.StatusFound || r.Header.Get("Location") != "/login?next=%2Faerie%2Fmesh" {
		t.Fatalf("old mesh page without a session: %d %q", r.StatusCode, r.Header.Get("Location"))
	}
	if r := do("GET", "/aerie/settings?tab=memory", "", nil); r.StatusCode != http.StatusFound || r.Header.Get("Location") != "/login?next=%2Faerie%2Fsettings%3Ftab%3Dmemory" {
		t.Fatalf("old settings page without a session: %d %q", r.StatusCode, r.Header.Get("Location"))
	}
	if r := do("GET", "/aerie/mesh", "", c); r.StatusCode != http.StatusFound || r.Header.Get("Location") != "/aerie/#/mesh" {
		t.Fatalf("old mesh page with a session: %d %q", r.StatusCode, r.Header.Get("Location"))
	}

	// Signing out clears the cookie and returns to the login page.
	r = do("GET", "/api/logout", "", c)
	if r.StatusCode != http.StatusSeeOther || r.Header.Get("Location") != "/login" {
		t.Fatalf("logout: %d %q", r.StatusCode, r.Header.Get("Location"))
	}
	cleared := false
	for _, ck := range r.Cookies() {
		if ck.Name == sessionCookie && ck.MaxAge < 0 {
			cleared = true
		}
	}
	if !cleared {
		t.Fatalf("logout did not clear the session cookie: %v", r.Cookies())
	}
}

// With a ui_dir, /login serves the login.html from that directory.
func TestConfiguredLoginPageServed(t *testing.T) {
	ui := t.TempDir()
	if err := os.WriteFile(filepath.Join(ui, "login.html"), []byte(`<p>configured sign in /BASE_PATH/assets/a.js</p>`), 0o644); err != nil {
		t.Fatal(err)
	}
	s := newTestAPI(t)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	fc, err := nvr.Parse([]byte("cameras: {yard: {ffmpeg: {inputs: [{path: 'rtsp://192.0.2.1/a', roles: [record]}]}}}"))
	if err != nil {
		t.Fatal(err)
	}
	s.EnableNVR(fc, ui, slog.New(slog.DiscardHandler))
	r := getPath(s, "/login")
	body := readBody(t, r)
	if r.StatusCode != http.StatusOK || !strings.Contains(body, "configured sign in") || strings.Contains(body, "/BASE_PATH") {
		t.Fatalf("/login with ui_dir: %d %q", r.StatusCode, body)
	}
}

// The storage redirect lands in the React Settings storage tab, and the old
// settings and mesh page addresses keep their query on the way into the app.
func TestRedirectsAndLinks(t *testing.T) {
	s := newTestAPI(t)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	if r := getPath(s, "/aerie/storage"); r.StatusCode != http.StatusFound || r.Header.Get("Location") != "/aerie/#/settings?tab=storage" {
		t.Fatalf("/aerie/storage: %d %q", r.StatusCode, r.Header.Get("Location"))
	}
	for p, want := range map[string]string{
		"/aerie/settings":            "/aerie/#/settings",
		"/aerie/settings?tab=memory": "/aerie/#/settings?tab=memory",
		"/aerie/mesh":                "/aerie/#/mesh",
	} {
		if r := getPath(s, p); r.StatusCode != http.StatusFound || r.Header.Get("Location") != want {
			t.Errorf("%s: %d %q, want 302 %q", p, r.StatusCode, r.Header.Get("Location"), want)
		}
	}
}

// The preview endpoint checks the range before the camera, and says which one
// is wrong.
func TestPreviewBadRangeAndUnknownCamera(t *testing.T) {
	s := newTestAPI(t)
	fc, err := nvr.Parse([]byte("cameras: {yard: {ffmpeg: {inputs: [{path: 'rtsp://192.0.2.1/a', roles: [record]}]}}}"))
	if err != nil {
		t.Fatal(err)
	}
	s.EnableNVR(fc, "", slog.New(slog.DiscardHandler))

	for _, p := range []string{
		"/api/preview/yard/start/20/end/10", // end before start
		"/api/preview/yard/start/10/end/10", // empty range
		"/api/preview/yard/start/nope/end/10",
	} {
		r := getPath(s, p)
		if r.StatusCode != http.StatusBadRequest || !strings.Contains(readBody(t, r), "Invalid time range") {
			t.Errorf("%s: %d, want 400 Invalid time range", p, r.StatusCode)
		}
	}

	r := getPath(s, "/api/preview/nope/start/10/end/20")
	if body := readBody(t, r); r.StatusCode != http.StatusNotFound || !strings.Contains(body, "No such camera") {
		t.Fatalf("unknown camera: %d %s", r.StatusCode, body)
	}

	// A known camera without recordings is a different 404.
	r = getPath(s, "/api/preview/yard/start/10/end/20")
	if body := readBody(t, r); r.StatusCode != http.StatusNotFound || !strings.Contains(body, "No previews") {
		t.Fatalf("known camera: %d %s", r.StatusCode, body)
	}
}
