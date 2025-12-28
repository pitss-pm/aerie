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
	os.WriteFile(filepath.Join(ui, "index.html"), []byte(`app src="/BASE_PATH/assets/a.js"`), 0o644)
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
	for _, p := range []string{"/api/config", "/api/stats", "/api/yard/latest.jpg", "/ws", "/live/mse/api/ws?src=yard", "/live/jsmpeg/yard"} {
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
	if got := text(do("GET", "/review", "", c)); got != `app src="/assets/a.js"` {
		t.Fatalf("page: %q", got)
	}
	body := text(do("GET", "/api/config", "", c))
	if strings.Contains(body, "pw@") || !json.Valid([]byte(body)) {
		t.Fatal("bad /api/config")
	}
	if r := do("DELETE", "/api/events/x", "", c); r.StatusCode != 501 {
		t.Fatalf("unported call: %d", r.StatusCode)
	}
	for range 12 {
		r = do("POST", "/api/login", `{"user":"admin","password":"wrong"}`, nil)
	}
	if r.StatusCode != 429 {
		t.Fatalf("no rate limit: %d", r.StatusCode)
	}
}
