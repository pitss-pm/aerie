package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/hwaccel"
	"aerie/internal/node"
)

// gpuFFmpeg is a fake ffmpeg that decodes and encodes on cuda.
func gpuFFmpeg(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "ffmpeg")
	script := `#!/bin/sh
for a in "$@"; do
	if [ "$a" = "-hwaccels" ]; then
		echo cuda
		exit 0
	fi
done
cat > /dev/null
case " $* " in
*" rawvideo "*)
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	;;
*)
	printf 'encoded video'
	;;
esac
exit 0
`
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func gpuAPI(t *testing.T, token string) (*nvrAPI, *node.Node) {
	t.Helper()
	yamlText := "node: {id: n, ffmpeg_path: \"" + gpuFFmpeg(t) + "\"}\n"
	if token != "" {
		yamlText += "api: {token: " + token + "}\n"
	}
	cfg, err := config.Parse([]byte(yamlText))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return &nvrAPI{s: New(n), log: slog.New(slog.DiscardHandler)}, n
}

func call(t *testing.T, f func(w http.ResponseWriter, r *http.Request), method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	f(rec, req)
	return rec
}

// The GPU settings can be read, but only changed with a token; an unknown mode
// is refused, and a good one shows in the next read.
func TestGPUSettings(t *testing.T) {
	// Without a token the change is forbidden, though it can still be read.
	a, _ := gpuAPI(t, "")
	rec := call(t, a.putGPU, "PUT", "/api/aerie/settings/gpu", `{"mode":"off"}`)
	if rec.Code != 403 || !strings.Contains(rec.Body.String(), "api.token") {
		t.Fatalf("without a token: %d %s", rec.Code, rec.Body.String())
	}
	rec = call(t, a.getGPU, "GET", "/api/aerie/gpu", "")
	if rec.Code != 200 {
		t.Fatalf("get without a token: %d %s", rec.Code, rec.Body.String())
	}

	a, n := gpuAPI(t, "s3cret")
	for _, mode := range []string{"quantum", "", "CUDA"} {
		rec := call(t, a.putGPU, "PUT", "/api/aerie/settings/gpu", `{"mode":"`+mode+`"}`)
		if rec.Code != 400 || !strings.Contains(rec.Body.String(), "graphics card") {
			t.Fatalf("mode %q: %d %s", mode, rec.Code, rec.Body.String())
		}
	}
	if mode := n.GPU().Status().Mode; mode != hwaccel.Off {
		t.Fatalf("a refused mode changed the setting to %q", mode)
	}

	rec = call(t, a.putGPU, "PUT", "/api/aerie/settings/gpu", `{"mode":"nvidia"}`)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "success") {
		t.Fatalf("put: %d %s", rec.Code, rec.Body.String())
	}
	rec = call(t, a.getGPU, "GET", "/api/aerie/gpu", "")
	var shown struct {
		Mode   string `json:"mode"`
		Active bool   `json:"active"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &shown); err != nil {
		t.Fatal(err)
	}
	if shown.Mode != hwaccel.NVIDIA || !shown.Active {
		t.Fatalf("get shows %+v", shown)
	}
}
