// Package workflow runs small graphs that react to what the cameras see: a
// trigger followed by actions.
package workflow

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// The node types. Event and Person are triggers, the others actions.
const (
	Event   = "event"   // an event starts
	Person  = "person"  // a face is matched
	Say     = "say"     // speak through a camera
	Move    = "move"    // pan or tilt a camera
	Webhook = "webhook" // call a URL
	Wait    = "wait"    // pause before what follows
)

const (
	maxWorkflows = 50
	maxNodes     = 30
	maxSeconds   = 60
	maxMove      = 5
	// DefaultCooldown is the seconds a workflow rests after it fired.
	DefaultCooldown = 30
)

// Workflow is a graph of nodes joined by edges.
type Workflow struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
	// Cooldown is the least seconds between two firings; 0 means
	// DefaultCooldown.
	Cooldown int    `json:"cooldown,omitempty"`
	Nodes    []Node `json:"nodes"`
	Edges    []Edge `json:"edges"`
}

// Node is one trigger or action. Only the fields of its type are used.
type Node struct {
	ID       string   `json:"id"`
	Type     string   `json:"type"`
	Position Position `json:"position"`
	Data     Data     `json:"data"`
}

// Position places a node on the canvas.
type Position struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// Data configures a node.
type Data struct {
	Camera    string  `json:"camera,omitempty"` // empty in a trigger: any
	Label     string  `json:"label,omitempty"`  // empty: any
	Person    string  `json:"person,omitempty"` // a person's ID or name; empty: any known
	Text      string  `json:"text,omitempty"`
	Voice     string  `json:"voice,omitempty"`
	Direction string  `json:"direction,omitempty"` // left, right, up or down
	Seconds   float64 `json:"seconds,omitempty"`
	URL       string  `json:"url,omitempty"`
}

// Edge runs Target after Source.
type Edge struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Target string `json:"target"`
}

// Trigger is what happened.
type Trigger struct {
	Kind     string `json:"kind"` // Event or Person
	EventID  string `json:"event_id"`
	Camera   string `json:"camera"`
	Label    string `json:"label"`
	PersonID string `json:"person_id,omitempty"`
	Name     string `json:"name,omitempty"`
}

func trigger(t string) bool { return t == Event || t == Person }

// Validate checks one workflow.
func (w Workflow) Validate() error {
	if w.ID == "" || strings.TrimSpace(w.Name) == "" || utf8.RuneCountInString(w.Name) > 80 {
		return errors.New("every workflow needs a name of up to 80 characters")
	}
	fail := func(format string, a ...any) error { return fmt.Errorf("%s: "+format, append([]any{w.Name}, a...)...) }
	if len(w.Nodes) > maxNodes || len(w.Edges) > 3*maxNodes {
		return fail("at most %d nodes", maxNodes)
	}
	if w.Cooldown < 0 || w.Cooldown > 86400 {
		return fail("the cooldown must be up to a day")
	}
	types := map[string]string{}
	for _, n := range w.Nodes {
		if n.ID == "" || types[n.ID] != "" {
			return fail("nodes need their own IDs")
		}
		types[n.ID] = n.Type
		d := n.Data
		switch n.Type {
		case Event, Person:
		case Say:
			if d.Camera == "" || strings.TrimSpace(d.Text) == "" || utf8.RuneCountInString(d.Text) > 300 {
				return fail("speaking needs a camera and up to 300 characters")
			}
		case Move:
			if d.Camera == "" || !slices.Contains([]string{"left", "right", "up", "down"}, d.Direction) || !(d.Seconds > 0 && d.Seconds <= maxMove) {
				return fail("moving needs a camera, a direction and up to %d seconds", maxMove)
			}
		case Webhook:
			u, err := url.Parse(d.URL)
			if err != nil || u.Scheme != "http" && u.Scheme != "https" || u.Host == "" {
				return fail("a webhook needs an http or https URL")
			}
		case Wait:
			if !(d.Seconds > 0 && d.Seconds <= maxSeconds) {
				return fail("a wait is up to %d seconds", maxSeconds)
			}
		default:
			return fail("unknown node type %q", n.Type)
		}
	}
	next := map[string][]string{}
	for _, e := range w.Edges {
		if types[e.Source] == "" || types[e.Target] == "" {
			return fail("an edge joins a missing node")
		}
		if trigger(types[e.Target]) {
			return fail("nothing can lead into a trigger")
		}
		next[e.Source] = append(next[e.Source], e.Target)
	}
	seen := map[string]int{} // 1 on the path, 2 done
	var loops func(id string) bool
	loops = func(id string) bool {
		if seen[id] != 0 {
			return seen[id] == 1
		}
		seen[id] = 1
		for _, t := range next[id] {
			if loops(t) {
				return true
			}
		}
		seen[id] = 2
		return false
	}
	for id := range types {
		if loops(id) {
			return fail("the nodes must not form a loop")
		}
	}
	return nil
}

// ValidateAll checks a whole set.
func ValidateAll(list []Workflow) error {
	if len(list) > maxWorkflows {
		return fmt.Errorf("at most %d workflows", maxWorkflows)
	}
	ids := map[string]bool{}
	for _, w := range list {
		if err := w.Validate(); err != nil {
			return err
		}
		if ids[w.ID] {
			return errors.New("two workflows have the same ID")
		}
		ids[w.ID] = true
	}
	return nil
}

// matches tells whether a trigger node answers to what happened.
func (n Node) matches(t Trigger) bool {
	d := n.Data
	if n.Type != t.Kind || d.Camera != "" && d.Camera != t.Camera {
		return false
	}
	if n.Type == Person {
		return d.Person == "" && t.Name != "" || d.Person != "" && (d.Person == t.PersonID || strings.EqualFold(d.Person, t.Name))
	}
	return d.Label == "" || d.Label == t.Label
}

// Actions is what a workflow can do.
type Actions interface {
	Say(ctx context.Context, camera, text, voice string) error
	// Move pans and tilts, each -1 to 1; both 0 stops.
	Move(ctx context.Context, camera string, pan, tilt float64) error
	Webhook(ctx context.Context, url string, body any) error
}

// Run is how a workflow's last firing went.
type Run struct {
	At      time.Time `json:"at"`
	Running bool      `json:"running"`
	Error   string    `json:"error,omitempty"`
}

// Engine fires workflows.
type Engine struct {
	actions Actions

	mu    sync.Mutex
	list  []Workflow
	runs  map[string]Run
	fired map[string]map[string]bool // workflow ID -> event and person already answered
	slots chan struct{}
	wg    sync.WaitGroup
}

// NewEngine returns an engine without workflows.
func NewEngine(a Actions) *Engine {
	return &Engine{actions: a, runs: map[string]Run{}, fired: map[string]map[string]bool{}, slots: make(chan struct{}, 8)}
}

// Set replaces the workflows.
func (e *Engine) Set(list []Workflow) {
	e.mu.Lock()
	e.list = slices.Clone(list)
	e.mu.Unlock()
}

// List returns the workflows and how each last went.
func (e *Engine) List() ([]Workflow, map[string]Run) {
	e.mu.Lock()
	defer e.mu.Unlock()
	runs := map[string]Run{}
	for id, r := range e.runs {
		runs[id] = r
	}
	return append([]Workflow{}, e.list...), runs
}

// Handle fires every enabled workflow with a trigger that matches, once for
// each event and person, and not while it rests.
func (e *Engine) Handle(ctx context.Context, t Trigger) {
	e.mu.Lock()
	defer e.mu.Unlock()
	key := t.Kind + " " + t.EventID + " " + t.PersonID
	for _, w := range e.list {
		if !w.Enabled || e.fired[w.ID][key] {
			continue
		}
		rest := time.Duration(w.Cooldown) * time.Second
		if w.Cooldown == 0 {
			rest = DefaultCooldown * time.Second
		}
		if r, ok := e.runs[w.ID]; ok && (r.Running || time.Since(r.At) < rest) {
			continue
		}
		var from []string
		for _, n := range w.Nodes {
			if n.matches(t) {
				from = append(from, n.ID)
			}
		}
		if len(from) == 0 {
			continue
		}
		if len(e.fired[w.ID]) > 1000 || e.fired[w.ID] == nil {
			e.fired[w.ID] = map[string]bool{}
		}
		e.fired[w.ID][key] = true
		e.startLocked(ctx, w, from, t)
	}
}

// Test runs a workflow now, as if its first trigger had fired.
func (e *Engine) Test(ctx context.Context, id string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	i := slices.IndexFunc(e.list, func(w Workflow) bool { return w.ID == id })
	if i < 0 {
		return errors.New("there is no such workflow")
	}
	w := e.list[i]
	if e.runs[w.ID].Running {
		return errors.New("this workflow is still running")
	}
	for _, n := range w.Nodes {
		if trigger(n.Type) {
			t := Trigger{Kind: n.Type, Camera: n.Data.Camera, Label: n.Data.Label, Name: n.Data.Person}
			if t.Label == "" {
				t.Label = "person"
			}
			e.startLocked(ctx, w, []string{n.ID}, t)
			return nil
		}
	}
	return errors.New("add a trigger first")
}

// Wait blocks until the runs that have started are over.
func (e *Engine) Wait() { e.wg.Wait() }

func (e *Engine) startLocked(ctx context.Context, w Workflow, from []string, t Trigger) {
	select {
	case e.slots <- struct{}{}:
	default:
		e.runs[w.ID] = Run{At: time.Now(), Error: "too many workflows were running"}
		return
	}
	e.runs[w.ID] = Run{At: time.Now(), Running: true}
	e.wg.Add(1)
	go func() {
		defer e.wg.Done()
		err := e.run(ctx, w, from, t)
		<-e.slots
		e.mu.Lock()
		defer e.mu.Unlock()
		r := Run{At: time.Now()}
		if err != nil {
			r.Error = err.Error()
		}
		e.runs[w.ID] = r
	}()
}

// run performs the actions that follow the triggers, one at a time, each once.
// A failed action stops what follows it, not its siblings.
func (e *Engine) run(ctx context.Context, w Workflow, from []string, t Trigger) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	nodes := map[string]Node{}
	for _, n := range w.Nodes {
		nodes[n.ID] = n
	}
	next := func(id string) (out []string) {
		for _, edge := range w.Edges {
			if edge.Source == id {
				out = append(out, edge.Target)
			}
		}
		return out
	}
	var queue []string
	for _, id := range from {
		queue = append(queue, next(id)...)
	}
	done := map[string]bool{}
	var failed error
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		if done[id] {
			continue
		}
		done[id] = true
		if err := e.act(ctx, w, nodes[id], t); err != nil {
			failed = errors.Join(failed, fmt.Errorf("%s: %w", nodes[id].Type, err))
			continue
		}
		queue = append(queue, next(id)...)
	}
	return failed
}

func (e *Engine) act(ctx context.Context, w Workflow, n Node, t Trigger) error {
	d := n.Data
	pause := func(seconds float64) error {
		select {
		case <-time.After(time.Duration(seconds * float64(time.Second))):
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	switch n.Type {
	case Wait:
		return pause(d.Seconds)
	case Say:
		name := t.Name
		if name == "" {
			name = "someone"
		}
		text := strings.NewReplacer("{camera}", strings.ReplaceAll(t.Camera, "_", " "), "{label}", t.Label, "{name}", name).Replace(d.Text)
		return e.actions.Say(ctx, d.Camera, text, d.Voice)
	case Move:
		const speed = 0.5
		v := map[string][2]float64{"left": {-speed, 0}, "right": {speed, 0}, "up": {0, speed}, "down": {0, -speed}}[d.Direction]
		// The camera stops by itself after two seconds: ask again while it
		// should keep going.
		for left := d.Seconds; left > 0; left -= 1.5 {
			if err := e.actions.Move(ctx, d.Camera, v[0], v[1]); err != nil {
				return err
			}
			if err := pause(min(left, 1.5)); err != nil {
				break
			}
		}
		stop, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		return e.actions.Move(stop, d.Camera, 0, 0)
	case Webhook:
		return e.actions.Webhook(ctx, d.URL, map[string]any{"workflow": w.Name, "trigger": t})
	}
	return nil // a trigger reached from another trigger does nothing
}
