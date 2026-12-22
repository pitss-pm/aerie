package discover

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"net"
	"net/http"
	"time"
)

// ErrNoPTZ means the camera cannot be moved.
var ErrNoPTZ = errors.New("this camera does not offer pan and tilt")

// PTZ moves one camera over ONVIF.
type PTZ struct {
	endpoint, profile string
	login             Login
}

func onvifClient() *http.Client {
	return &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// OpenPTZ finds how to move the camera at host. It fails with ErrRefused when
// the camera does not take the login, and ErrNoPTZ when it cannot move.
func OpenPTZ(ctx context.Context, host string, login Login) (*PTZ, error) {
	client := onvifClient()
	var last error = errors.New("has no ONVIF service")
	for _, port := range onvifPorts {
		base := "http://" + net.JoinHostPort(host, port) + "/onvif/"
		var profiles struct {
			List []struct {
				Token string    `xml:"token,attr"`
				PTZ   *struct{} `xml:"PTZConfiguration"`
			} `xml:"Body>GetProfilesResponse>Profiles"`
		}
		if err := soap(ctx, client, base+"media_service", login, `<trt:GetProfiles/>`, &profiles); err != nil {
			if errors.Is(err, ErrRefused) {
				return nil, err
			}
			last = err
			continue
		}
		for _, p := range profiles.List {
			if p.PTZ != nil {
				return &PTZ{base + "ptz_service", p.Token, login}, nil
			}
		}
		return nil, ErrNoPTZ
	}
	return nil, last
}

const ptzNS = `xmlns:tptz="http://www.onvif.org/ver20/ptz/wsdl"`

func (p *PTZ) token() string {
	var b bytes.Buffer
	xml.EscapeText(&b, []byte(p.profile))
	return b.String()
}

// Move pans (-1 left to 1 right) and tilts (-1 down to 1 up) until Stop, or
// for two seconds should Stop not arrive.
func (p *PTZ) Move(ctx context.Context, pan, tilt float64) error {
	var out struct{}
	return soap(ctx, onvifClient(), p.endpoint, p.login, fmt.Sprintf(
		`<tptz:ContinuousMove %s><tptz:ProfileToken>%s</tptz:ProfileToken><tptz:Velocity><tt:PanTilt x="%.2f" y="%.2f"/></tptz:Velocity><tptz:Timeout>PT2S</tptz:Timeout></tptz:ContinuousMove>`,
		ptzNS, p.token(), pan, tilt), &out)
}

// Stop ends a move.
func (p *PTZ) Stop(ctx context.Context) error {
	var out struct{}
	return soap(ctx, onvifClient(), p.endpoint, p.login, fmt.Sprintf(
		`<tptz:Stop %s><tptz:ProfileToken>%s</tptz:ProfileToken><tptz:PanTilt>true</tptz:PanTilt><tptz:Zoom>true</tptz:Zoom></tptz:Stop>`,
		ptzNS, p.token()), &out)
}
