package node

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/track"
	"aerie/internal/workflow"
)

// workflowNode builds a node whose settings (and so its workflows) live in dir.
func workflowNode(t *testing.T, settings string) *Node {
	t.Helper()
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + settings + "}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\"}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func sampleWorkflow() workflow.Workflow {
	return workflow.Workflow{ID: "w1", Name: "Front door", Enabled: true, Nodes: []workflow.Node{
		{ID: "t", Type: workflow.Event, Data: workflow.Data{Camera: "yard", Label: "person"}},
		{ID: "s", Type: workflow.Say, Data: workflow.Data{Camera: "yard", Text: "Hello {name}"}},
	}, Edges: []workflow.Edge{{ID: "e1", Source: "t", Target: "s"}}}
}

// Workflows saved on one node are read back by a new node from the same
// settings folder, and an invalid set changes nothing.
func TestSetWorkflowsPersistsAndRefusesInvalid(t *testing.T) {
	settings := filepath.Join(t.TempDir(), "settings.yml")
	n := workflowNode(t, settings)
	want := []workflow.Workflow{sampleWorkflow()}
	if err := n.SetWorkflows(want); err != nil {
		t.Fatal(err)
	}

	// A node built again on the same folder sees them.
	again := workflowNode(t, settings)
	got, _ := again.Workflows()
	if len(got) != 1 || got[0].ID != "w1" || got[0].Name != "Front door" || !got[0].Enabled {
		t.Fatalf("after a restart: %+v", got)
	}
	if len(got[0].Nodes) != 2 || got[0].Nodes[1].Data.Text != "Hello {name}" || len(got[0].Edges) != 1 {
		t.Fatalf("after a restart, the graph changed: %+v", got[0])
	}

	// Invalid sets: duplicate workflow IDs, a node type without its fields,
	// and an edge into a trigger.
	badSets := map[string][]workflow.Workflow{
		"duplicate workflow IDs": {sampleWorkflow(), sampleWorkflow()},
		"unknown node type": {{
			ID: "w2", Name: "Broken", Enabled: true,
			Nodes: []workflow.Node{{ID: "x", Type: "teleport"}},
		}},
		"edge into a trigger": {{
			ID: "w3", Name: "Backwards", Enabled: true,
			Nodes: []workflow.Node{
				{ID: "t", Type: workflow.Event},
				{ID: "t2", Type: workflow.Person},
				{ID: "s", Type: workflow.Say, Data: workflow.Data{Camera: "yard", Text: "Hi"}},
			},
			Edges: []workflow.Edge{{ID: "e", Source: "s", Target: "t2"}},
		}},
	}
	for name, list := range badSets {
		t.Run(name, func(t *testing.T) {
			if err := again.SetWorkflows(list); err == nil {
				t.Fatal("SetWorkflows accepted an invalid set")
			}
			kept, _ := again.Workflows()
			if len(kept) != 1 || kept[0].ID != "w1" {
				t.Fatalf("the invalid set replaced the old one: %+v", kept)
			}
		})
	}
	// The refused sets were not saved either.
	if got, _ := workflowNode(t, settings).Workflows(); len(got) != 1 || got[0].ID != "w1" {
		t.Fatalf("an invalid set reached the database: %+v", got)
	}
}

// A webhook is a JSON POST.
func TestWebhookPostsJSON(t *testing.T) {
	type seen struct {
		method string
		ctype  string
		body   map[string]any
	}
	got := make(chan seen, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		got <- seen{method: r.Method, ctype: r.Header.Get("Content-Type"), body: body}
	}))
	defer srv.Close()

	if err := (nodeActions{}).Webhook(context.Background(), srv.URL, map[string]any{"workflow": "Front door"}); err != nil {
		t.Fatal(err)
	}
	select {
	case s := <-got:
		if s.method != http.MethodPost || s.ctype != "application/json" || s.body["workflow"] != "Front door" {
			t.Fatalf("webhook request: %+v", s)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the webhook never arrived")
	}
}

// A redirect is answered, not followed, and a failing URL stays out of the
// error because it can hold a key.
func TestWebhookDoesNotFollowRedirectsAndHidesTheURL(t *testing.T) {
	hit := make(chan struct{}, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/to" {
			hit <- struct{}{}
			return
		}
		http.Redirect(w, r, "/to", http.StatusFound)
	}))
	defer srv.Close()

	err := (nodeActions{}).Webhook(context.Background(), srv.URL+"/from", nil)
	if err == nil || !strings.Contains(err.Error(), "302") {
		t.Fatalf("redirect: %v, want the 302 answer", err)
	}
	select {
	case <-hit:
		t.Fatal("the redirect was followed")
	default:
	}

	// The server is gone, so the call fails with its address in a url.Error;
	// that must be unwrapped.
	srv.Close()
	err = (nodeActions{}).Webhook(context.Background(), srv.URL+"/secret-key", nil)
	if err == nil {
		t.Fatal("a closed server accepted the webhook")
	}
	if strings.Contains(err.Error(), "secret-key") || strings.Contains(err.Error(), srv.URL) {
		t.Fatalf("the URL leaked into the error: %v", err)
	}
}

// An event started in the store reaches a webhook workflow through watchEvents.
func TestEventStartsWebhookWorkflow(t *testing.T) {
	n := workflowNode(t, filepath.Join(t.TempDir(), "settings.yml"))
	type posted struct {
		Workflow string           `json:"workflow"`
		Trigger  workflow.Trigger `json:"trigger"`
	}
	got := make(chan posted, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var p posted
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		got <- p
	}))
	defer srv.Close()

	if err := n.SetWorkflows([]workflow.Workflow{{
		ID: "w1", Name: "Hook", Enabled: true,
		Nodes: []workflow.Node{
			{ID: "t", Type: workflow.Event, Data: workflow.Data{Camera: "yard", Label: "person"}},
			{ID: "a", Type: workflow.Webhook, Data: workflow.Data{URL: srv.URL}},
		},
		Edges: []workflow.Edge{{ID: "e", Source: "t", Target: "a"}},
	}}); err != nil {
		t.Fatal(err)
	}

	messages, unsubscribe := n.Events().Subscribe()
	defer unsubscribe()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		n.watchEvents(ctx, messages)
		close(done)
	}()
	defer func() {
		cancel()
		<-done
	}()

	n.Events().Start("yard", track.Track{ID: "ev1", Label: "person", Start: time.Now(), Updated: time.Now()})

	select {
	case p := <-got:
		if p.Workflow != "Hook" || p.Trigger.Kind != workflow.Event || p.Trigger.EventID != "ev1" ||
			p.Trigger.Camera != "yard" || p.Trigger.Label != "person" {
			t.Fatalf("webhook body: %+v", p)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the event did not fire the webhook")
	}
}

// The webhook client's body is drained: a server that sends more than the
// limit still answers.
func TestWebhookDrainsTheAnswer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		w.Write([]byte(strings.Repeat("x", 1<<17)))
	}))
	defer srv.Close()
	if err := (nodeActions{}).Webhook(context.Background(), srv.URL, nil); err != nil {
		t.Fatal(err)
	}
}
