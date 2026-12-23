package node

import (
	"context"
	"net/url"
	"time"

	"aerie/internal/discover"
)

type onvifEntry struct {
	at        time.Time
	supported bool
}

// SpeaksONVIF tells whether a camera answers ONVIF. A yes is remembered for an
// hour, a no for a minute, so that a camera that was off is asked again.
func (n *Node) SpeaksONVIF(ctx context.Context, camera string) bool {
	cam, ok := n.Pool().Cameras[camera]
	if !ok {
		return false
	}
	u, err := url.Parse(cam.URL)
	if err != nil || u.Hostname() == "" {
		return false
	}
	host := u.Hostname()
	if v, ok := n.onvif.Load(host); ok {
		e := v.(onvifEntry)
		if age := time.Since(e.at); e.supported && age < time.Hour || age < time.Minute {
			return e.supported
		}
	}
	yes := discover.SpeaksONVIF(ctx, host)
	if ctx.Err() == nil { // a caller that gave up learned nothing
		n.onvif.Store(host, onvifEntry{time.Now(), yes})
	}
	return yes
}
