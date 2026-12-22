package nvr

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestWithRenameManualAndRemove(t *testing.T) {
	c, err := Parse([]byte("cameras:\n  old: {ffmpeg: {inputs: [{path: 'rtsp://192.0.2.1/a', roles: [record]}]}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	// old was renamed to front and a manual camera was added.
	out := c.With(map[string]string{
		"front": "rtsp://192.0.2.1:5543/a",
		"gate":  "rtsp://192.0.2.9/live",
	})
	if strings.Join(out.Cameras, ",") != "front,gate" {
		t.Fatalf("cameras: %v", out.Cameras)
	}
	doc, err := json.Marshal(out.Document())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(doc), `"old"`) || !strings.Contains(string(doc), `"front"`) || !strings.Contains(string(doc), `"gate"`) {
		t.Fatalf("document: %s", doc)
	}
	if !out.Known("front") || out.Known("old") || !out.Known("gate") {
		t.Fatalf("known cameras: front=%v old=%v gate=%v", out.Known("front"), out.Known("old"), out.Known("gate"))
	}
	// Removing a camera leaves only the remaining one.
	one := c.With(map[string]string{"old": "rtsp://192.0.2.1/a"})
	if strings.Join(one.Cameras, ",") != "old" {
		t.Fatalf("one camera: %v", one.Cameras)
	}
}
