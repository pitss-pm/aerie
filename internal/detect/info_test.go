package detect

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Info reads the new answer, makes the old one (device and model only) work,
// and reports a detector that is down or answers nonsense.
func TestRemoteInfo(t *testing.T) {
	serve := func(t *testing.T, body string, status int) *Remote {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet || r.URL.Path != "/" {
				t.Errorf("%s %s", r.Method, r.URL.Path)
			}
			w.WriteHeader(status)
			w.Write([]byte(body))
		}))
		t.Cleanup(srv.Close)
		return NewRemote(srv.URL)
	}

	info, err := serve(t, `{"device":"NVIDIA (CUDA)","model":"yolox.onnx","runtime":"ONNX Runtime","reason":"the card failed"}`, http.StatusOK).Info(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if info.Device != "NVIDIA (CUDA)" || info.Model != "yolox.onnx" || info.Runtime != "ONNX Runtime" || info.Reason != "the card failed" {
		t.Fatalf("info = %+v", info)
	}

	// An older detector leaves out runtime and reason.
	info, err = serve(t, `{"device":"CPU","model":"ssdlite.xml"}`, http.StatusOK).Info(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if info.Device != "CPU" || info.Model != "ssdlite.xml" || info.Runtime != "" || info.Reason != "" {
		t.Fatalf("old info = %+v", info)
	}

	if _, err := serve(t, "detector is down", http.StatusInternalServerError).Info(context.Background()); err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("500: %v", err)
	}
	if _, err := serve(t, `{"device":`, http.StatusOK).Info(context.Background()); err == nil {
		t.Fatal("bad JSON was accepted")
	}

	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	url := srv.URL
	srv.Close()
	if _, err := NewRemote(url).Info(context.Background()); err == nil {
		t.Fatal("a closed detector answered")
	}
}
