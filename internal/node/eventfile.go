package node

import (
	"context"
	"encoding/json"
	"time"

	"aerie/internal/event"
	"aerie/internal/upload"
)

// eventsEvery is how often changed events are written to storage.
const eventsEvery = time.Minute

// keepEvents reads the events saved in storage and writes them back as they
// change, so that they outlive a restart. Nothing goes to a local disk unless
// the disk is the storage.
func (n *Node) keepEvents(ctx context.Context) {
	name := "events-" + n.cfg.Node.ID + ".json"
	var written uint64
	loaded := false
	save := func() {
		docs, ok := n.up.Library().(upload.Documents)
		if !ok {
			return
		}
		tctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if !loaded {
			// Never write before reading: that would drop what is there.
			b, err := docs.LoadDoc(tctx, name)
			var list []event.Saved
			if err == nil && b != nil {
				err = json.Unmarshal(b, &list)
			}
			if err != nil {
				n.log.Warn("cannot read the saved events", "err", err)
				return
			}
			n.events.Import(list)
			loaded = true
		}
		changes := n.events.Changes()
		if changes == written {
			return
		}
		b, err := json.Marshal(n.events.Export())
		if err == nil {
			err = docs.SaveDoc(tctx, name, b)
		}
		if err != nil {
			n.log.Warn("cannot save the events", "err", err)
			return
		}
		written = changes
	}
	save()
	t := time.NewTicker(eventsEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			save()
			return
		case <-t.C:
			save()
		}
	}
}
