package node

import (
	"context"
	"log/slog"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/speech"
)

// sayNode is a node with one RTSP camera and one camera that is not RTSP.
func sayNode(t *testing.T) *Node {
	t.Helper()
	cfg, err := config.Parse([]byte(`node: {id: n}
pool: {cameras: {yard: {url: "rtsp://x/1"}, web: {url: "http://x/1"}}}
`))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// TestSayRefusesBadInput checks that Say rejects a camera it does not know, one
// that is not RTSP, empty or too long text, and a voice that does not exist,
// before it tries to reach any camera.
func TestSayRefusesBadInput(t *testing.T) {
	n := sayNode(t)
	tests := []struct {
		name   string
		camera string
		text   string
		voice  string
		want   string
	}{
		{"unknown camera", "attic", "hello", "en", "There is no camera"},
		{"non-RTSP camera", "web", "hello", "en", "Speech needs an RTSP camera"},
		{"empty text", "yard", "   \n\t", "en", "Enter up to 300 characters"},
		{"too long text", "yard", strings.Repeat("a", speech.MaxText+1), "en", "Enter up to 300 characters"},
		{"unknown voice", "yard", "hello", "klingon", "Unknown voice"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := n.Say(context.Background(), tt.camera, tt.text, tt.voice)
			if err == nil {
				t.Fatal("Say accepted it")
			}
			if !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("Say said %q, want it to mention %q", err, tt.want)
			}
		})
	}
}
