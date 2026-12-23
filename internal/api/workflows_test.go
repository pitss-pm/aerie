package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"aerie/internal/config"
	"aerie/internal/node"
	"aerie/internal/workflow"
)

// GET and PUT /api/aerie/workflows need the token, and a saved set comes back
// as it was sent.
func TestWorkflowsAPINeedsTokenAndRoundTrips(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + file + "}\napi: {token: s3cret}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	h := s.Handler()

	do := func(method, path, body, token string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if body != "" {
			r.Header.Set("Content-Type", "application/json")
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}

	// A workflow as the UI sends it.
	saved := workflow.Workflow{ID: "w1", Name: "Front door", Enabled: true, Cooldown: 45, Nodes: []workflow.Node{
		{ID: "t", Type: workflow.Event, Position: workflow.Position{X: 10, Y: 20}, Data: workflow.Data{Camera: "yard", Label: "person"}},
		{ID: "s", Type: workflow.Say, Position: workflow.Position{X: 30, Y: 40}, Data: workflow.Data{Camera: "yard", Text: "Hello {name}", Voice: "hi"}},
	}, Edges: []workflow.Edge{{ID: "e1", Source: "t", Target: "s"}}}
	body, err := json.Marshal(map[string]any{"workflows": []workflow.Workflow{saved}})
	if err != nil {
		t.Fatal(err)
	}

	// Without the token both are refused.
	if w := do("GET", "/api/aerie/workflows", "", ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("GET without a token: %d %s", w.Code, w.Body.String())
	}
	if w := do("PUT", "/api/aerie/workflows", string(body), ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("PUT without a token: %d %s", w.Code, w.Body.String())
	}

	// With it, an empty set is listed first.
	w := do("GET", "/api/aerie/workflows", "", "s3cret")
	if w.Code != http.StatusOK {
		t.Fatalf("GET: %d %s", w.Code, w.Body.String())
	}
	var got struct {
		Workflows []workflow.Workflow     `json:"workflows"`
		Runs      map[string]workflow.Run `json:"runs"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Workflows) != 0 || got.Runs == nil || len(got.Runs) != 0 {
		t.Fatalf("empty list: %s", w.Body.String())
	}

	if w := do("PUT", "/api/aerie/workflows", string(body), "s3cret"); w.Code != http.StatusOK {
		t.Fatalf("PUT: %d %s", w.Code, w.Body.String())
	}

	w = do("GET", "/api/aerie/workflows", "", "s3cret")
	if w.Code != http.StatusOK {
		t.Fatalf("GET after PUT: %d %s", w.Code, w.Body.String())
	}
	got.Workflows, got.Runs = nil, nil
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Workflows) != 1 {
		t.Fatalf("got %d workflows, want 1: %s", len(got.Workflows), w.Body.String())
	}
	back := got.Workflows[0]
	if back.ID != saved.ID || back.Name != saved.Name || !back.Enabled || back.Cooldown != 45 {
		t.Fatalf("workflow came back as %+v", back)
	}
	if len(back.Nodes) != 2 || back.Nodes[0].Data.Camera != "yard" || back.Nodes[1].Data.Text != "Hello {name}" ||
		back.Nodes[1].Data.Voice != "hi" || back.Nodes[1].Position.X != 30 {
		t.Fatalf("nodes came back as %+v", back.Nodes)
	}
	if len(back.Edges) != 1 || back.Edges[0].Source != "t" || back.Edges[0].Target != "s" {
		t.Fatalf("edges came back as %+v", back.Edges)
	}

	// An invalid set is a 400 and changes nothing.
	broken, _ := json.Marshal(map[string]any{"workflows": []workflow.Workflow{{ID: "w2", Name: "Broken", Enabled: true,
		Nodes: []workflow.Node{{ID: "x", Type: "teleport"}}}}})
	if w := do("PUT", "/api/aerie/workflows", string(broken), "s3cret"); w.Code != http.StatusBadRequest {
		t.Fatalf("PUT of an invalid set: %d %s", w.Code, w.Body.String())
	}
	w = do("GET", "/api/aerie/workflows", "", "s3cret")
	got.Workflows = nil
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Workflows) != 1 || got.Workflows[0].ID != "w1" {
		t.Fatalf("the invalid set replaced the saved one: %s", w.Body.String())
	}
}
