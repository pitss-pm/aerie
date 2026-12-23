package api

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gorilla/websocket"

	"aerie/internal/config"
	"aerie/internal/node"
)

// talkServer builds an Aerie API for a node with the given configuration.
func talkServer(t *testing.T, yaml string) *Server {
	t.Helper()
	cfg, err := config.Parse([]byte(yaml))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	return s
}

func talkRequest(s *Server, r *http.Request) *http.Response {
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, r)
	return w.Result()
}

// TestPostTalkNeedsTokenAndContentType checks the guards in front of a voice
// message: the API token, the content type, and the maximum length.
func TestPostTalkNeedsTokenAndContentType(t *testing.T) {
	s := talkServer(t, "node: {id: n}\napi: {token: s3cret}")
	const path = "/api/aerie/talk/yard"
	post := func(token, contentType string, body []byte) *http.Response {
		r := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if contentType != "" {
			r.Header.Set("Content-Type", contentType)
		}
		return talkRequest(s, r)
	}

	if r := post("", "application/octet-stream", []byte{0, 0}); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("without a token: %d, want 401", r.StatusCode)
	}
	if r := post("wrong", "application/octet-stream", []byte{0, 0}); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("with a wrong token: %d, want 401", r.StatusCode)
	}
	if r := post("s3cret", "application/json", []byte("{}")); r.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("as JSON: %d, want 415", r.StatusCode)
	}
	if r := post("s3cret", "", []byte{0, 0}); r.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("without a content type: %d, want 415", r.StatusCode)
	}
	if r := post("s3cret", "application/octet-stream", make([]byte, node.MaxVoice+1)); r.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("too long: %d, want 413", r.StatusCode)
	}
	// A short message gets past the guards to the camera lookup.
	r := post("s3cret", "application/octet-stream", []byte{0, 0})
	body, _ := io.ReadAll(r.Body)
	if r.StatusCode != http.StatusBadRequest || !strings.Contains(string(body), "There is no camera") {
		t.Fatalf("short message: %d %s", r.StatusCode, body)
	}
}

// TestPostTalkWithoutConfiguredToken checks that the endpoint says what to set
// when the node has no API token at all.
func TestPostTalkWithoutConfiguredToken(t *testing.T) {
	s := talkServer(t, "node: {id: n}")
	r := httptest.NewRequest(http.MethodPost, "/api/aerie/talk/yard", bytes.NewReader([]byte{0, 0}))
	r.Header.Set("Content-Type", "application/octet-stream")
	resp := talkRequest(s, r)
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusForbidden || !strings.Contains(string(body), "api.token") {
		t.Fatalf("without api.token: %d %s", resp.StatusCode, body)
	}
}

// TestGetTalkReportsHTTPSPort checks that /api/aerie/talk tells a page where
// HTTPS is, so a microphone-less page can link to it.
func TestGetTalkReportsHTTPSPort(t *testing.T) {
	for _, tt := range []struct {
		name string
		yaml string
		want int
	}{
		{"with TLS", "node: {id: n}\napi: {tls_listen: \"127.0.0.1:8443\"}", 8443},
		{"without TLS", "node: {id: n}", 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			s := talkServer(t, tt.yaml)
			r := getPath(s, "/api/aerie/talk")
			if r.StatusCode != http.StatusOK {
				t.Fatalf("%d", r.StatusCode)
			}
			var got struct {
				HTTPSPort  int `json:"https_port"`
				MaxSeconds int `json:"max_seconds"`
			}
			if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
				t.Fatal(err)
			}
			if got.HTTPSPort != tt.want {
				t.Fatalf("https_port = %d, want %d", got.HTTPSPort, tt.want)
			}
			if got.MaxSeconds != node.MaxVoice/16000 {
				t.Fatalf("max_seconds = %d, want %d", got.MaxSeconds, node.MaxVoice/16000)
			}
		})
	}
}

// TestCertificateIsMadeOnceAndReused checks that the self-signed certificate
// kept beside the settings is reused, with a private key only its owner can
// read.
func TestCertificateIsMadeOnceAndReused(t *testing.T) {
	dir := t.TempDir()
	first, err := certificate("", "", dir)
	if err != nil {
		t.Fatal(err)
	}
	second, err := certificate("", "", dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Certificate) == 0 || len(second.Certificate) == 0 || !bytes.Equal(first.Certificate[0], second.Certificate[0]) {
		t.Fatal("certificate was made again instead of reused")
	}
	key, err := os.Stat(filepath.Join(dir, "tls.key"))
	if err != nil {
		t.Fatal(err)
	}
	if perm := key.Mode().Perm(); perm != 0o600 {
		t.Fatalf("key file mode %o, want 600", perm)
	}
	if _, err := os.Stat(filepath.Join(dir, "tls.crt")); err != nil {
		t.Fatal(err)
	}
}

// TestSessionCookieOverTLS checks that HTTPS signs in with its own secure
// cookie, and that a plain HTTP sign in still works afterwards.
func TestSessionCookieOverTLS(t *testing.T) {
	s := talkServer(t, "node: {id: n}\napi: {token: s3cret}")
	tlsSrv := httptest.NewTLSServer(s.Handler())
	t.Cleanup(tlsSrv.Close)
	plainSrv := httptest.NewServer(s.Handler())
	t.Cleanup(plainSrv.Close)

	login := func(client *http.Client, base string) *http.Cookie {
		t.Helper()
		r, err := client.Post(base+"/api/login", "application/json", strings.NewReader(`{"user":"admin","password":"s3cret"}`))
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		if r.StatusCode != http.StatusOK {
			t.Fatalf("login at %s: %d", base, r.StatusCode)
		}
		cookies := r.Cookies()
		if len(cookies) != 1 {
			t.Fatalf("login at %s: %d cookies", base, len(cookies))
		}
		return cookies[0]
	}

	secure := login(tlsSrv.Client(), tlsSrv.URL)
	if secure.Name != sessionCookie+"_tls" || !secure.Secure || !secure.HttpOnly {
		t.Fatalf("TLS cookie: %+v", secure)
	}
	plain := login(plainSrv.Client(), plainSrv.URL)
	if plain.Name != sessionCookie || plain.Secure || !plain.HttpOnly {
		t.Fatalf("plain cookie: %+v", plain)
	}

	get := func(client *http.Client, base string, c *http.Cookie) int {
		t.Helper()
		req, err := http.NewRequest(http.MethodGet, base+"/api/aerie/overview", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.AddCookie(c)
		r, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		return r.StatusCode
	}
	if code := get(tlsSrv.Client(), tlsSrv.URL, secure); code != http.StatusOK {
		t.Fatalf("TLS session: %d, want 200", code)
	}
	if code := get(plainSrv.Client(), plainSrv.URL, plain); code != http.StatusOK {
		t.Fatalf("plain session after the TLS one: %d, want 200", code)
	}
}

// TestTalkWebsocketRefusals checks that the live talk socket turns away pages
// of other sites and callers without the token.
func TestTalkWebsocketRefusals(t *testing.T) {
	s := talkServer(t, "node: {id: n}\napi: {token: s3cret}")
	srv := httptest.NewServer(s.Handler())
	t.Cleanup(srv.Close)
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/aerie/talk/yard/ws"

	t.Run("foreign origin", func(t *testing.T) {
		header := http.Header{"Origin": []string{"http://elsewhere.example"}}
		conn, resp, err := websocket.DefaultDialer.Dial(wsURL+"?token=s3cret", header)
		if err == nil {
			conn.Close()
			t.Fatal("the websocket accepted a foreign origin")
		}
		if resp == nil || resp.StatusCode != http.StatusForbidden {
			t.Fatalf("foreign origin: %v, response %v", err, resp)
		}
	})

	t.Run("without token", func(t *testing.T) {
		conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
		if err == nil {
			conn.Close()
			t.Fatal("the websocket accepted a caller without the token")
		}
		if resp == nil || resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("without token: %v, response %v", err, resp)
		}
	})
}
