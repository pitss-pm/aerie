package node

import (
	"context"
	"errors"
	"net/url"
	"time"

	"aerie/internal/discover"
)

// ptzKeep is how long what a camera said about moving is remembered.
const ptzKeep = 5 * time.Minute

type ptzEntry struct {
	host string
	at   time.Time
	ptz  *discover.PTZ
	err  error
}

// ONVIFWorks tells whether a camera accepts the ONVIF login, whether or not it
// can move.
func (n *Node) ONVIFWorks(ctx context.Context, camera string) bool {
	e, err := n.onvifOf(ctx, camera)
	return err == nil && (e.err == nil || errors.Is(e.err, discover.ErrNoPTZ))
}

// onvifOf logs in to a camera over ONVIF; answers are remembered so that a move
// starts at once. The error says why it could not be asked.
func (n *Node) onvifOf(ctx context.Context, camera string) (ptzEntry, error) {
	cam, ok := n.Pool().Cameras[camera]
	if !ok {
		return ptzEntry{}, bad("There is no camera %q.", camera)
	}
	u, err := url.Parse(cam.URL)
	if err != nil || u.Hostname() == "" {
		return ptzEntry{}, bad("This camera has no network address.")
	}
	login := discover.Login{Username: n.cfg.Discovery.ONVIF.Username, Password: n.cfg.Discovery.ONVIF.Password}
	if login.Password == "" {
		return ptzEntry{}, bad("Set discovery.onvif to the camera's ONVIF login to move it.")
	}
	n.ptzMu.Lock()
	e, ok := n.ptz[camera]
	n.ptzMu.Unlock()
	if !ok || e.host != u.Hostname() || time.Since(e.at) > ptzKeep || e.ptz == nil && time.Since(e.at) > 30*time.Second {
		p, err := discover.OpenPTZ(ctx, u.Hostname(), login)
		e = ptzEntry{u.Hostname(), time.Now(), p, err}
		n.ptzMu.Lock()
		if ctx.Err() == nil { // a caller that gave up learned nothing
			n.ptz[camera] = e
		}
		n.ptzMu.Unlock()
	}
	return e, nil
}

// ptzOf finds how to move a camera.
func (n *Node) ptzOf(ctx context.Context, camera string) (*discover.PTZ, error) {
	e, err := n.onvifOf(ctx, camera)
	if err != nil {
		return nil, err
	}
	switch {
	case errors.Is(e.err, discover.ErrRefused):
		return nil, bad("The camera refused the ONVIF login. Set the same ONVIF password in the camera's app.")
	case errors.Is(e.err, discover.ErrNoPTZ):
		return nil, bad("This camera cannot pan or tilt.")
	case e.err != nil:
		return nil, bad("The camera does not answer over ONVIF.")
	}
	return e.ptz, nil
}

// CanMove tells whether a camera can be moved; the error says why not.
func (n *Node) CanMove(ctx context.Context, camera string) error {
	_, err := n.ptzOf(ctx, camera)
	return err
}

// MoveCamera pans and tilts a camera, each -1 to 1; both 0 stops it.
func (n *Node) MoveCamera(ctx context.Context, camera string, pan, tilt float64) error {
	if !(pan >= -1 && pan <= 1 && tilt >= -1 && tilt <= 1) {
		return bad("Pan and tilt must be between -1 and 1.")
	}
	p, err := n.ptzOf(ctx, camera)
	if err != nil {
		return err
	}
	if pan == 0 && tilt == 0 {
		err = p.Stop(ctx)
	} else {
		err = p.Move(ctx, pan, tilt)
	}
	if err != nil {
		return bad("The camera did not take the move.")
	}
	return nil
}
