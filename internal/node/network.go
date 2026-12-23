package node

import (
	"sync"
	"time"

	"aerie/internal/netinfo"
)

// clientWindow is how long a device counts as active after its last request.
// The status bar asks every 2 s while its page is shown.
const clientWindow = 15 * time.Second

// clientSeen remembers when each address last made a request.
type clientSeen struct {
	mu sync.Mutex
	at map[string]time.Time
}

func (c *clientSeen) saw(host string, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.at == nil {
		c.at = map[string]time.Time{}
	}
	c.at[host] = now
}

// active counts the recent addresses and forgets the others.
func (c *clientSeen) active(now time.Time) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	for host, at := range c.at {
		if now.Sub(at) > clientWindow {
			delete(c.at, host)
		}
	}
	return len(c.at)
}

// SawClient is told by the API who is asking.
func (n *Node) SawClient(host string) { n.seen.saw(host, time.Now()) }

// OverviewNetwork is how this node is reached and by how many.
type OverviewNetwork struct {
	Addresses []netinfo.Address `json:"addresses"`
	Clients   int               `json:"clients"`
	// WiFi says a network can be chosen: there is a Wi-Fi card, and a wired
	// connection that stays up whatever happens to it.
	WiFi bool `json:"wifi"`
}

func (n *Node) network() OverviewNetwork {
	i := netinfo.Read()
	return OverviewNetwork{Addresses: i.Addresses, Clients: n.seen.active(time.Now()), WiFi: i.LAN && i.WiFiCard}
}
