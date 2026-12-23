package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/netinfo"
	"aerie/internal/node"
)

func TestWiFi(t *testing.T) {
	handler := func(t *testing.T, extra string) http.Handler {
		cfg, err := config.Parse([]byte("node: {id: n}\n" + extra))
		if err != nil {
			t.Fatal(err)
		}
		n, err := node.New(cfg, slog.New(slog.DiscardHandler))
		if err != nil {
			t.Fatal(err)
		}
		s := New(n)
		s.EnableAerie(slog.New(slog.DiscardHandler))
		return s.Handler()
	}
	oldInfo, oldRun := wifi.info, wifi.run
	t.Cleanup(func() { wifi.info, wifi.run = oldInfo, oldRun })

	wired := netinfo.Info{LAN: true, WiFiCard: true}
	const good = `{"ssid":"Home","password":"password1"}`
	for _, c := range []struct {
		name, method, kind, body, token string
		info                            netinfo.Info
		fails                           bool
		want                            int
		ran                             bool
	}{
		{"list", "GET", "", "", "s3cret", wired, false, http.StatusOK, true},
		{"join", "POST", "application/json", good, "s3cret", wired, false, http.StatusOK, true},
		{"no token set", "POST", "application/json", good, "", wired, false, http.StatusForbidden, false},
		{"no cable", "POST", "application/json", good, "s3cret", netinfo.Info{WiFiCard: true}, false, http.StatusConflict, false},
		{"form post", "POST", "text/plain", good, "s3cret", wired, false, http.StatusUnsupportedMediaType, false},
		{"bad name", "POST", "application/json", `{"ssid":""}`, "s3cret", wired, false, http.StatusBadRequest, false},
		{"nmcli fails", "POST", "application/json", good, "s3cret", wired, true, http.StatusBadGateway, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			var calls [][]string
			wifi.info = func() netinfo.Info { return c.info }
			wifi.run = func(_ context.Context, _ string, args ...string) (string, error) {
				calls = append(calls, args)
				if c.fails {
					return "", errors.New("no network with SSID")
				}
				return "", nil
			}
			extra := ""
			if c.token != "" {
				extra = "api: {token: " + c.token + "}\n"
			}
			r := httptest.NewRequest(c.method, "/api/aerie/wifi", strings.NewReader(c.body))
			r.Header.Set("Authorization", "Bearer "+c.token)
			r.Header.Set("Content-Type", c.kind)
			w := httptest.NewRecorder()
			handler(t, extra).ServeHTTP(w, r)
			if w.Code != c.want || (len(calls) > 0) != c.ran {
				t.Fatalf("status %d, calls %v: %s", w.Code, calls, w.Body)
			}
			if c.name == "join" && !slices.Contains(calls[0], "Home") {
				t.Fatalf("calls %v", calls)
			}
		})
	}
}
