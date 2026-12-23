package node

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"

	"aerie/internal/event"
	"aerie/internal/workflow"
)

// nodeActions lets workflows use this node's cameras.
type nodeActions struct{ *Node }

func (a nodeActions) Move(ctx context.Context, camera string, pan, tilt float64) error {
	return a.MoveCamera(ctx, camera, pan, tilt)
}

var webhookClient = &http.Client{
	Timeout: 10 * time.Second,
	// What was configured is what is called.
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func (a nodeActions) Webhook(ctx context.Context, address string, body any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, address, bytes.NewReader(b))
	if err != nil {
		return errors.New("the URL cannot be called")
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := webhookClient.Do(req)
	if err != nil {
		// The URL can hold a key, so it stays out of the message.
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return err
	}
	defer res.Body.Close()
	io.Copy(io.Discard, io.LimitReader(res.Body, 1<<16))
	if res.StatusCode >= 300 {
		return fmt.Errorf("the server answered %d", res.StatusCode)
	}
	return nil
}

// loadWorkflows reads the saved workflows.
func (n *Node) loadWorkflows() {
	n.workflows = workflow.NewEngine(nodeActions{n})
	if n.cameras == nil {
		return
	}
	b, err := n.cameras.Document("workflows")
	var list []workflow.Workflow
	if err == nil && b != nil {
		err = json.Unmarshal(b, &list)
	}
	if err != nil {
		n.log.Warn("cannot read the workflows", "err", err)
		return
	}
	n.workflows.Set(list)
}

// Workflows returns them with how each last went.
func (n *Node) Workflows() ([]workflow.Workflow, map[string]workflow.Run) { return n.workflows.List() }

// SetWorkflows replaces and keeps them.
func (n *Node) SetWorkflows(list []workflow.Workflow) error {
	if err := workflow.ValidateAll(list); err != nil {
		return bad("%s.", err)
	}
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	if n.cameras != nil {
		b, err := json.Marshal(list)
		if err == nil {
			err = n.cameras.SaveDocument("workflows", b)
		}
		if err != nil {
			return fmt.Errorf("%w: %v", ErrNotSaved, err)
		}
	}
	n.workflows.Set(list)
	return nil
}

// TestWorkflow runs one now.
func (n *Node) TestWorkflow(id string) error {
	if err := n.workflows.Test(n.runContext(), id); err != nil {
		return bad("%s.", err)
	}
	return nil
}

func (n *Node) runContext() context.Context {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.runCtx == nil {
		return context.Background()
	}
	return n.runCtx
}

// watchEvents fires workflows as events start and faces are matched.
func (n *Node) watchEvents(ctx context.Context, messages <-chan event.Message) {
	for {
		select {
		case <-ctx.Done():
			return
		case m := <-messages:
			for _, t := range triggersOf(m) {
				n.workflows.Handle(ctx, t)
			}
		}
	}
}

// triggersOf is what a change to an event sets off.
func triggersOf(m event.Message) []workflow.Trigger {
	e := m.After
	var out []workflow.Trigger
	if m.Type == event.Created {
		out = append(out, workflow.Trigger{Kind: workflow.Event, EventID: e.ID, Camera: e.Camera, Label: e.Label})
	}
	for _, f := range e.Faces {
		t := workflow.Trigger{Kind: workflow.Person, EventID: e.ID, Camera: e.Camera, Label: e.Label, PersonID: f.PersonID}
		if f.Known {
			t.Name = f.Name
		}
		out = append(out, t)
	}
	return out
}
