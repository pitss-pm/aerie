package api

import (
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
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
	// The root serves the Vite index as it was built.
	if got := readBody(t, r); got != string(index) {
		t.Fatalf("/aerie/ body:\n%s\nwant:\n%s", got, index)
	}

	// Every hashed asset of the build is served with its real type.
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
	}

	if r := getPath(s, "/aerie/file.js"); r.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown asset: %d", r.StatusCode)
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
