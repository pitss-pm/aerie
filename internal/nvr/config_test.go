package nvr

import (
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
)

func load(t *testing.T) *Config {
	t.Helper()
	raw, err := os.ReadFile("testdata/config.yml")
	if err != nil {
		t.Fatal(err)
	}
	c, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func diff(path string, want, got any, out *[]string) {
	w, ok1 := want.(map[string]any)
	g, ok2 := got.(map[string]any)
	if ok1 && ok2 {
		for k := range w {
			diff(path+"."+k, w[k], g[k], out)
		}
		for k := range g {
			if _, ok := w[k]; !ok {
				*out = append(*out, fmt.Sprintf("%s.%s: extra %v", path, k, g[k]))
			}
		}
		return
	}
	if !reflect.DeepEqual(want, got) {
		*out = append(*out, fmt.Sprintf("%s: want %v, got %v", path, want, got))
	}
}

// golden.json is the expected document for testdata/config.yml.
func TestMatchesGolden(t *testing.T) {
	b, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var want, got map[string]any
	if err := json.Unmarshal(b, &want); err != nil {
		t.Fatal(err)
	}
	b, _ = json.Marshal(load(t).Document())
	json.Unmarshal(b, &got)
	// Aerie's own live streams replace go2rtc's.
	delete(want, "go2rtc")
	delete(got, "go2rtc")
	for _, c := range got["cameras"].(map[string]any) {
		delete(c.(map[string]any), "ffmpeg_cmds")
	}
	var d []string
	diff("", want, got, &d)
	if len(d) > 0 {
		t.Fatalf("%d differences from the golden document:\n%s", len(d), strings.Join(d, "\n"))
	}
}

func TestDocumentHasNoCredentials(t *testing.T) {
	c, err := Parse([]byte(`
mqtt: {password: SECRET1}
proxy: {auth_secret: SECRET2}
genai: {api_key: SECRET3}
environment_vars: {X: SECRET4}
go2rtc: {streams: {a: ["rtsp://u:SECRET5@h/x"]}}
cameras:
  a:
    ffmpeg: {inputs: [{path: "rtsp://u:SECRET6@h/x", roles: [record]}]}
    onvif: {host: h, user: SECRET7, password: SECRET8}
`))
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(c.Document())
	if strings.Contains(string(b), "SECRET") {
		t.Fatalf("credentials in /api/config: %s", b)
	}
	if got := c.Pool()["a"].URL; got != "rtsp://u:SECRET6@h/x" {
		t.Fatalf("pool url %q", got)
	}
}

func TestCameraGroups(t *testing.T) {
	c, err := Parse([]byte(`
cameras:
  front:
    ffmpeg: {inputs: [{path: "rtsp://192.0.2.1/a", roles: [record]}]}
  back:
    ffmpeg: {inputs: [{path: "rtsp://192.0.2.2/a", roles: [record]}]}
camera_groups:
  outside:
    cameras: [front, back]
    order: 1
  empty:
    cameras: []
`))
	if err != nil {
		t.Fatal(err)
	}
	got := c.CameraGroups()
	if len(got) != 1 || strings.Join(got["outside"], ",") != "front,back" {
		t.Fatalf("camera groups %+v", got)
	}
}

func TestPool(t *testing.T) {
	p := load(t).Pool()
	if len(p) != 2 || *p["back"].Enabled || !*p["front"].Upload || p["back"].URL != "rtsp://192.0.2.2/a" {
		t.Fatalf("pool %+v", p)
	}
}
