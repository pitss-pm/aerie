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
	if r := do("GET", "/aerie/storage", "", nil); r.StatusCode != 302 {
		t.Fatalf("settings page without a session: %d", r.StatusCode)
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
