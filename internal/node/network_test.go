package node

import (
	"testing"
	"time"
)

func TestActiveClients(t *testing.T) {
	var c clientSeen
	now := time.Now()
	c.saw("10.0.0.1", now.Add(-time.Minute))
	c.saw("10.0.0.2", now)
	c.saw("10.0.0.2", now)
	c.saw("10.0.0.3", now.Add(-clientWindow))
	if got := c.active(now); got != 2 {
		t.Fatalf("got %d clients, want 2", got)
	}
}
