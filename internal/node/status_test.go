package node

import (
	"encoding/json"
	"log/slog"
	"strings"
	"testing"

	"aerie/internal/config"
)

// An empty camera pool is an empty list, not null: the UI treats null as
// "still loading" and never shows the empty state.
func TestStatusCamerasAreAList(t *testing.T) {
	cfg, err := config.Parse([]byte("node: {id: n}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(n.Status())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"cameras":[]`) {
		t.Fatalf("cameras is not an empty list: %s", b)
	}
}
