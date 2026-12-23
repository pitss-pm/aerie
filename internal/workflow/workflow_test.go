package workflow

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

// call is one thing the fake actions were asked to do.
type call struct {
	kind   string
	camera string
	text   string
	voice  string
	pan    float64
	tilt   float64
	url    string
	body   any
}

// fakeActions records what the engine did, and can fail chosen calls.
type fakeActions struct {
	mu    sync.Mutex
	calls []call
	fail  func(c call) error
}

func (f *fakeActions) record(c call) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, c)
	if f.fail != nil {
		return f.fail(c)
	}
	return nil
}

func (f *fakeActions) Say(_ context.Context, camera, text, voice string) error {
	return f.record(call{kind: "say", camera: camera, text: text, voice: voice})
}

func (f *fakeActions) Move(_ context.Context, camera string, pan, tilt float64) error {
	return f.record(call{kind: "move", camera: camera, pan: pan, tilt: tilt})
}

func (f *fakeActions) Webhook(_ context.Context, url string, body any) error {
	return f.record(call{kind: "webhook", url: url, body: body})
}

func (f *fakeActions) list() []call {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]call{}, f.calls...)
}

func (f *fakeActions) texts(kind string) []string {
	var out []string
	for _, c := range f.list() {
		if c.kind == kind {
			out = append(out, c.text)
		}
	}
	return out
}

func n(id, typ string, d Data) Node { return Node{ID: id, Type: typ, Data: d} }

func e(source, target string) Edge {
	return Edge{ID: source + "-" + target, Source: source, Target: target}
}

// one returns a workflow with a single event trigger and the given nodes after it.
func one(nodes ...Node) Workflow {
	return Workflow{ID: "w", Name: "Test", Enabled: true, Nodes: append([]Node{n("t", Event, Data{})}, nodes...)}
}

func eventTrigger(id string) Trigger {
	return Trigger{Kind: Event, EventID: id, Camera: "yard", Label: "person"}
}

// fire runs one trigger through the engine and waits for it.
func fire(t *testing.T, w Workflow, tr Trigger) *fakeActions {
	t.Helper()
	f := &fakeActions{}
	eng := NewEngine(f)
	eng.Set([]Workflow{w})
	eng.Handle(context.Background(), tr)
	eng.Wait()
	return f
}

func TestValidateWorkflowBasics(t *testing.T) {
	valid := func() Workflow {
		return Workflow{ID: "w1", Name: "Front door", Enabled: true, Nodes: []Node{
			n("t", Event, Data{Camera: "yard"}),
			n("s", Say, Data{Camera: "yard", Text: "Hello"}),
		}, Edges: []Edge{e("t", "s")}}
	}
	if err := valid().Validate(); err != nil {
		t.Fatalf("a valid workflow was refused: %v", err)
	}

	tests := []struct {
		name string
		w    func(Workflow) Workflow
		want string
	}{
		{"no ID", func(w Workflow) Workflow { w.ID = ""; return w }, "needs a name"},
		{"no name", func(w Workflow) Workflow { w.Name = ""; return w }, "needs a name"},
		{"blank name", func(w Workflow) Workflow { w.Name = "  \t "; return w }, "needs a name"},
		{"long name", func(w Workflow) Workflow { w.Name = strings.Repeat("a", 81); return w }, "needs a name"},
		{"long name in runes", func(w Workflow) Workflow { w.Name = strings.Repeat("é", 81); return w }, "needs a name"},
		{"80 runes are fine", func(w Workflow) Workflow { w.Name = strings.Repeat("é", 80); return w }, ""},
		{"negative cooldown", func(w Workflow) Workflow { w.Cooldown = -1; return w }, "cooldown must be up to a day"},
		{"cooldown over a day", func(w Workflow) Workflow { w.Cooldown = 86401; return w }, "cooldown must be up to a day"},
		{"a day of cooldown is fine", func(w Workflow) Workflow { w.Cooldown = 86400; return w }, ""},
		{"duplicate node IDs", func(w Workflow) Workflow {
			w.Nodes = append(w.Nodes, n("t", Event, Data{}))
			return w
		}, "nodes need their own IDs"},
		{"empty node ID", func(w Workflow) Workflow {
			w.Nodes = append(w.Nodes, n("", Event, Data{}))
			return w
		}, "nodes need their own IDs"},
		{"edge to a missing node", func(w Workflow) Workflow {
			w.Edges = append(w.Edges, e("t", "nope"))
			return w
		}, "an edge joins a missing node"},
		{"edge from a missing node", func(w Workflow) Workflow {
			w.Edges = append(w.Edges, e("nope", "s"))
			return w
		}, "an edge joins a missing node"},
		{"edge into a trigger", func(w Workflow) Workflow {
			w.Nodes = append(w.Nodes, n("t2", Person, Data{}))
			w.Edges = append(w.Edges, e("s", "t2"))
			return w
		}, "nothing can lead into a trigger"},
		{"loop", func(w Workflow) Workflow {
			w.Nodes = append(w.Nodes, n("s2", Say, Data{Camera: "yard", Text: "again"}))
			w.Edges = append(w.Edges, e("s", "s2"), e("s2", "s"))
			return w
		}, "must not form a loop"},
		{"unknown node type", func(w Workflow) Workflow {
			w.Nodes = append(w.Nodes, n("x", "teleport", Data{}))
			return w
		}, `unknown node type "teleport"`},
		{"too many nodes", func(w Workflow) Workflow {
			w.Nodes = []Node{n("t", Event, Data{})}
			for i := 0; i < maxNodes; i++ {
				w.Nodes = append(w.Nodes, n(fmt.Sprintf("n%d", i), Event, Data{}))
			}
			return w
		}, "at most 30 nodes"},
		{"too many edges", func(w Workflow) Workflow {
			for i := 0; i < 3*maxNodes+1; i++ {
				w.Edges = append(w.Edges, Edge{ID: fmt.Sprint(i), Source: "t", Target: "s"})
			}
			return w
		}, "at most 30 nodes"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.w(valid()).Validate()
			if tt.want == "" {
				if err != nil {
					t.Fatalf("Validate: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("Validate: %v, want it to mention %q", err, tt.want)
			}
		})
	}
}

// Every node type checks the fields it needs, and only those.
func TestValidateNodeRequirements(t *testing.T) {
	tests := []struct {
		name string
		node Node
		want string
	}{
		{"event needs nothing", n("x", Event, Data{}), ""},
		{"person needs nothing", n("x", Person, Data{}), ""},
		{"say is fine", n("x", Say, Data{Camera: "yard", Text: "Hi"}), ""},
		{"say needs a camera", n("x", Say, Data{Text: "Hi"}), "speaking needs a camera"},
		{"say needs text", n("x", Say, Data{Camera: "yard", Text: " \n "}), "speaking needs a camera"},
		{"say is at most 300 runes", n("x", Say, Data{Camera: "yard", Text: strings.Repeat("é", 300)}), ""},
		{"say over 300 runes", n("x", Say, Data{Camera: "yard", Text: strings.Repeat("é", 301)}), "speaking needs a camera"},
		{"move is fine", n("x", Move, Data{Camera: "yard", Direction: "left", Seconds: 1}), ""},
		{"move needs a camera", n("x", Move, Data{Direction: "left", Seconds: 1}), "moving needs a camera"},
		{"move needs a direction", n("x", Move, Data{Camera: "yard", Seconds: 1}), "moving needs a camera"},
		{"move direction must be known", n("x", Move, Data{Camera: "yard", Direction: "sideways", Seconds: 1}), "moving needs a camera"},
		{"move needs seconds", n("x", Move, Data{Camera: "yard", Direction: "up", Seconds: 0}), "moving needs a camera"},
		{"move is at most 5 seconds", n("x", Move, Data{Camera: "yard", Direction: "up", Seconds: 5}), ""},
		{"move over 5 seconds", n("x", Move, Data{Camera: "yard", Direction: "up", Seconds: 5.1}), "moving needs a camera"},
		{"webhook is fine", n("x", Webhook, Data{URL: "https://example.com/hook?key=1"}), ""},
		{"webhook needs http", n("x", Webhook, Data{URL: "ftp://example.com/hook"}), "webhook needs an http or https URL"},
		{"webhook needs a host", n("x", Webhook, Data{URL: "http:///hook"}), "webhook needs an http or https URL"},
		{"webhook rejects garbage", n("x", Webhook, Data{URL: "://nope"}), "webhook needs an http or https URL"},
		{"wait is fine", n("x", Wait, Data{Seconds: 0.5}), ""},
		{"wait needs seconds", n("x", Wait, Data{}), "a wait is up to 60 seconds"},
		{"wait is at most a minute", n("x", Wait, Data{Seconds: 60}), ""},
		{"wait over a minute", n("x", Wait, Data{Seconds: 60.1}), "a wait is up to 60 seconds"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := one()
			w.Nodes = append(w.Nodes, tt.node)
			err := w.Validate()
			if tt.want == "" {
				if err != nil {
					t.Fatalf("Validate: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("Validate: %v, want it to mention %q", err, tt.want)
			}
		})
	}
}

func TestValidateAll(t *testing.T) {
	wf := func(id string) Workflow {
		return Workflow{ID: id, Name: "W " + id, Nodes: []Node{n("t", Event, Data{})}}
	}
	if err := ValidateAll([]Workflow{wf("a"), wf("b")}); err != nil {
		t.Fatalf("a valid set was refused: %v", err)
	}
	if err := ValidateAll(nil); err != nil {
		t.Fatalf("an empty set was refused: %v", err)
	}
	if err := ValidateAll([]Workflow{wf("a"), wf("a")}); err == nil || !strings.Contains(err.Error(), "same ID") {
		t.Fatalf("duplicate IDs: %v", err)
	}
	var many []Workflow
	for i := 0; i <= maxWorkflows; i++ {
		many = append(many, wf(fmt.Sprintf("w%d", i)))
	}
	if err := ValidateAll(many); err == nil || !strings.Contains(err.Error(), "at most 50 workflows") {
		t.Fatalf("too many workflows: %v", err)
	}
}

func TestHandleMatchesTriggers(t *testing.T) {
	tests := []struct {
		name    string
		trigger Node
		happen  Trigger
		fires   bool
	}{
		{"event matches its kind", n("x", Event, Data{}), eventTrigger("e1"), true},
		{"event does not answer a face", n("x", Event, Data{}), Trigger{Kind: Person, EventID: "e1", Name: "Ada"}, false},
		{"person does not answer an event", n("x", Person, Data{}), eventTrigger("e1"), false},
		{"camera matches", n("x", Event, Data{Camera: "yard"}), eventTrigger("e1"), true},
		{"another camera does not", n("x", Event, Data{Camera: "door"}), eventTrigger("e1"), false},
		{"label matches", n("x", Event, Data{Label: "person"}), eventTrigger("e1"), true},
		{"another label does not", n("x", Event, Data{Label: "car"}), eventTrigger("e1"), false},
		{"a known face matches any known", n("x", Person, Data{}), Trigger{Kind: Person, EventID: "e1", PersonID: "p1", Name: "Ada"}, true},
		{"an unknown face does not match any known", n("x", Person, Data{}), Trigger{Kind: Person, EventID: "e1"}, false},
		{"person by name, any case", n("x", Person, Data{Person: "Ada"}), Trigger{Kind: Person, EventID: "e1", PersonID: "p1", Name: "ada"}, true},
		{"another name does not", n("x", Person, Data{Person: "Ada"}), Trigger{Kind: Person, EventID: "e1", PersonID: "p1", Name: "Bob"}, false},
		{"person by ID", n("x", Person, Data{Person: "p1"}), Trigger{Kind: Person, EventID: "e1", PersonID: "p1"}, true},
		{"another ID does not", n("x", Person, Data{Person: "p1"}), Trigger{Kind: Person, EventID: "e1", PersonID: "p2"}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := Workflow{ID: "w", Name: "Test", Enabled: true, Nodes: []Node{tt.trigger, n("s", Say, Data{Camera: "yard", Text: "Hi"})},
				Edges: []Edge{e("x", "s")}}
			f := fire(t, w, tt.happen)
			if got := len(f.texts("say")); (got > 0) != tt.fires {
				t.Fatalf("fired %d times, want fires=%v", got, tt.fires)
			}
		})
	}
}

func TestHandleSkipsDisabledWorkflows(t *testing.T) {
	w := one(n("s", Say, Data{Camera: "yard", Text: "Hi"}))
	w.Enabled = false
	w.Edges = []Edge{e("t", "s")}
	if f := fire(t, w, eventTrigger("e1")); len(f.list()) != 0 {
		t.Fatalf("a disabled workflow fired: %+v", f.list())
	}
}

// An event is answered once, even after the cooldown, while another event waits
// for the cooldown to pass.
func TestHandleOncePerEventAndCooldown(t *testing.T) {
	w := one(n("s", Say, Data{Camera: "yard", Text: "Hi"}))
	w.Cooldown = 1
	w.Edges = []Edge{e("t", "s")}
	f := &fakeActions{}
	eng := NewEngine(f)
	eng.Set([]Workflow{w})

	eng.Handle(context.Background(), eventTrigger("e1"))
	eng.Wait()
	eng.Handle(context.Background(), eventTrigger("e1")) // already answered
	eng.Wait()
	eng.Handle(context.Background(), eventTrigger("e2")) // still resting
	eng.Wait()
	if got := len(f.list()); got != 1 {
		t.Fatalf("fired %d times during the cooldown, want 1", got)
	}

	time.Sleep(1100 * time.Millisecond)
	eng.Handle(context.Background(), eventTrigger("e1")) // rested, but e1 is done
	eng.Wait()
	eng.Handle(context.Background(), eventTrigger("e2")) // rested and new
	eng.Wait()
	if got := len(f.list()); got != 2 {
		t.Fatalf("fired %d times after the cooldown, want 2", got)
	}
}

func TestTestRunsWithoutCooldown(t *testing.T) {
	w := one(n("s", Say, Data{Camera: "yard", Text: "Hi"}))
	w.Cooldown = 86400
	w.Edges = []Edge{e("t", "s")}
	f := &fakeActions{}
	eng := NewEngine(f)
	eng.Set([]Workflow{w})

	eng.Handle(context.Background(), eventTrigger("e1"))
	eng.Wait()
	eng.Handle(context.Background(), eventTrigger("e2")) // blocked by the cooldown
	eng.Wait()
	if got := len(f.list()); got != 1 {
		t.Fatalf("fired %d times, want 1", got)
	}

	if err := eng.Test(context.Background(), "w"); err != nil {
		t.Fatal(err)
	}
	eng.Wait()
	if got := len(f.list()); got != 2 {
		t.Fatalf("Test fired %d times in all, want 2", got)
	}

	if err := eng.Test(context.Background(), "nope"); err == nil {
		t.Fatal("Test accepted an unknown workflow")
	}
	noTrigger := Workflow{ID: "x", Name: "No trigger", Enabled: true, Nodes: []Node{n("s", Say, Data{Camera: "yard", Text: "Hi"})}}
	eng.Set([]Workflow{noTrigger})
	if err := eng.Test(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), "trigger") {
		t.Fatalf("Test without a trigger: %v", err)
	}
}

// A diamond joins again at the bottom, but every node still runs once.
func TestRunChainsAndBranchesOnce(t *testing.T) {
	w := Workflow{ID: "w", Name: "Test", Enabled: true, Nodes: []Node{
		n("t", Event, Data{}),
		n("a", Say, Data{Camera: "yard", Text: "a"}),
		n("b", Say, Data{Camera: "yard", Text: "b"}),
		n("c", Say, Data{Camera: "yard", Text: "c"}),
		n("d", Say, Data{Camera: "yard", Text: "d"}),
		n("j", Say, Data{Camera: "yard", Text: "join"}),
	}, Edges: []Edge{
		e("t", "a"), e("t", "b"),
		e("a", "c"), e("a", "d"),
		e("b", "d"),
		e("c", "j"), e("d", "j"),
	}}
	f := fire(t, w, eventTrigger("e1"))
	got := f.texts("say")
	want := []string{"a", "b", "c", "d", "join"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("ran %v, want %v", got, want)
	}
}

// A failed action stops what follows it, but not its siblings.
func TestRunFailedActionStopsOnlyItsBranch(t *testing.T) {
	f := &fakeActions{fail: func(c call) error {
		if c.text == "fail" {
			return errors.New("boom")
		}
		return nil
	}}
	eng := NewEngine(f)
	eng.Set([]Workflow{{ID: "w", Name: "Test", Enabled: true, Nodes: []Node{
		n("t", Event, Data{}),
		n("bad", Say, Data{Camera: "yard", Text: "fail"}),
		n("after", Say, Data{Camera: "yard", Text: "after"}),
		n("ok", Say, Data{Camera: "yard", Text: "ok"}),
	}, Edges: []Edge{e("t", "bad"), e("t", "ok"), e("bad", "after")}}})
	eng.Handle(context.Background(), eventTrigger("e1"))
	eng.Wait()

	if got := f.texts("say"); strings.Join(got, ",") != "fail,ok" {
		t.Fatalf("ran %v, want the failing branch stopped and the sibling run", got)
	}
	_, runs := eng.List()
	if r := runs["w"]; r.Running || !strings.Contains(r.Error, "boom") {
		t.Fatalf("run: %+v", r)
	}
}

// A move longer than the camera's two-second window is asked for again, then
// stopped.
func TestMoveRepeatsAndStops(t *testing.T) {
	w := one(n("m", Move, Data{Camera: "yard", Direction: "right", Seconds: 1.51}))
	w.Edges = []Edge{e("t", "m")}
	f := fire(t, w, eventTrigger("e1"))
	var moves []call
	for _, c := range f.list() {
		if c.kind == "move" {
			moves = append(moves, c)
		}
	}
	if len(moves) != 3 {
		t.Fatalf("moved %d times, want twice and then a stop: %+v", len(moves), moves)
	}
	for _, m := range moves[:2] {
		if m.camera != "yard" || m.pan != 0.5 || m.tilt != 0 {
			t.Fatalf("move: %+v", m)
		}
	}
	if last := moves[2]; last.camera != "yard" || last.pan != 0 || last.tilt != 0 {
		t.Fatalf("the last move is not a stop: %+v", last)
	}
}

func TestSayFillsPlaceholders(t *testing.T) {
	w := Workflow{ID: "w", Name: "Test", Enabled: true, Nodes: []Node{
		n("t", Person, Data{Person: "p1"}),
		n("s", Say, Data{Camera: "front_yard", Text: "Hi {name}, {camera} saw a {label}", Voice: "hi"}),
	}, Edges: []Edge{e("t", "s")}}
	tr := Trigger{Kind: Person, EventID: "e1", Camera: "front_yard", Label: "person", PersonID: "p1", Name: "Ada"}
	f := fire(t, w, tr)
	got := f.list()
	if len(got) != 1 || got[0].text != "Hi Ada, front yard saw a person" || got[0].camera != "front_yard" || got[0].voice != "hi" {
		t.Fatalf("say: %+v", got)
	}

	// An unknown face has no name.
	f = fire(t, w, Trigger{Kind: Person, EventID: "e1", Camera: "front_yard", Label: "person", PersonID: "p1"})
	if got := f.list(); len(got) != 1 || got[0].text != "Hi someone, front yard saw a person" {
		t.Fatalf("say without a name: %+v", got)
	}
}

func TestWebhookCarriesTheWorkflowAndTrigger(t *testing.T) {
	w := one(n("h", Webhook, Data{URL: "https://example.com/hook"}))
	w.Name = "Front door"
	w.Edges = []Edge{e("t", "h")}
	f := fire(t, w, eventTrigger("e1"))
	got := f.list()
	if len(got) != 1 || got[0].kind != "webhook" || got[0].url != "https://example.com/hook" {
		t.Fatalf("webhook: %+v", got)
	}
	body, ok := got[0].body.(map[string]any)
	if !ok || body["workflow"] != "Front door" {
		t.Fatalf("webhook body: %#v", got[0].body)
	}
	if tr, ok := body["trigger"].(Trigger); !ok || tr.EventID != "e1" || tr.Kind != Event {
		t.Fatalf("webhook trigger: %#v", body["trigger"])
	}
}
