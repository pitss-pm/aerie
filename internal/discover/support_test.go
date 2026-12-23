package discover

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSpeaksONVIF(t *testing.T) {
	answers := map[string]struct {
		status int
		body   string
		want   bool
	}{
		"a camera":         {200, `<s:Envelope><s:Body><tds:GetSystemDateAndTimeResponse/></s:Body></s:Envelope>`, true},
		"another web page": {200, `<html>router</html>`, false},
		"no such page":     {404, `GetSystemDateAndTimeResponse`, false},
	}
	for name, a := range answers {
		t.Run(name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				b, _ := io.ReadAll(r.Body)
				if r.URL.Path != "/onvif/device_service" || !strings.Contains(string(b), "GetSystemDateAndTime") {
					t.Errorf("asked %s %q", r.URL.Path, b)
				}
				w.WriteHeader(a.status)
				io.WriteString(w, a.body)
			}))
			defer srv.Close()
			host, port, _ := net.SplitHostPort(srv.Listener.Addr().String())
			old := onvifPorts
			onvifPorts = []string{port}
			defer func() { onvifPorts = old }()
			if got := SpeaksONVIF(context.Background(), host); got != a.want {
				t.Fatalf("SpeaksONVIF = %v, want %v", got, a.want)
			}
		})
	}
}
