package discover

import (
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/xml"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

// ptzMove is a ContinuousMove request as the camera sees it.
type ptzMove struct {
	ProfileToken string `xml:"ProfileToken"`
	Velocity     struct {
		PanTilt struct {
			X float64 `xml:"x,attr"`
			Y float64 `xml:"y,attr"`
		} `xml:"PanTilt"`
	} `xml:"Velocity"`
	Timeout string `xml:"Timeout"`
}

// ptzStop is a Stop request as the camera sees it.
type ptzStop struct {
	ProfileToken string `xml:"ProfileToken"`
	PanTilt      bool   `xml:"PanTilt"`
	Zoom         bool   `xml:"Zoom"`
}

// ptzRequest is what the fake camera decodes.
type ptzRequest struct {
	Header struct {
		Security struct {
			UsernameToken struct {
				Username string `xml:"Username"`
				Password struct {
					Value string `xml:",chardata"`
				} `xml:"Password"`
				Nonce   string `xml:"Nonce"`
				Created string `xml:"Created"`
			} `xml:"UsernameToken"`
		} `xml:"Security"`
	} `xml:"Header"`
	Body struct {
		GetProfiles    *struct{} `xml:"GetProfiles"`
		ContinuousMove *ptzMove  `xml:"ContinuousMove"`
		Stop           *ptzStop  `xml:"Stop"`
	} `xml:"Body"`
}

type ptzCalls struct {
	move *ptzMove
	stop *ptzStop
}

// ptzServer pretends to be a camera with an ONVIF media service, and a PTZ
// service when ptz is set. It checks the login digest like onvifServer does.
func ptzServer(t *testing.T, ptz bool) (*httptest.Server, *ptzCalls) {
	t.Helper()
	calls := &ptzCalls{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req ptzRequest
		if err := xml.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("bad request XML: %v", err)
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		tok := req.Header.Security.UsernameToken
		nonce, err := base64.StdEncoding.DecodeString(tok.Nonce)
		if err != nil {
			t.Errorf("nonce %q: %v", tok.Nonce, err)
		}
		sum := sha1.Sum([]byte(string(nonce) + tok.Created + "secret"))
		w.Header().Set("Content-Type", "application/soap+xml; charset=utf-8")
		if tok.Username != "admin" || tok.Password.Value != base64.StdEncoding.EncodeToString(sum[:]) {
			fmt.Fprint(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>ter:NotAuthorized</s:Value></s:Subcode></s:Code><s:Reason><s:Text xml:lang="en">NotAuthorized</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>`)
			return
		}
		switch r.URL.Path {
		case "/onvif/media_service":
			if req.Body.GetProfiles == nil {
				t.Errorf("unexpected media request")
				http.Error(w, "unexpected", http.StatusBadRequest)
				return
			}
			profile := `<trt:Profiles token="profile-1" fixed="true"/>`
			if ptz {
				profile = `<trt:Profiles token="profile-1" fixed="true"><trt:PTZConfiguration token="ptz-1"/></trt:Profiles>`
			}
			fmt.Fprintf(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><trt:GetProfilesResponse xmlns:trt="http://www.onvif.org/ver10/media/wsdl">%s</trt:GetProfilesResponse></s:Body></s:Envelope>`, profile)
		case "/onvif/ptz_service":
			switch {
			case req.Body.ContinuousMove != nil:
				calls.move = req.Body.ContinuousMove
				fmt.Fprint(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><tptz:ContinuousMoveResponse xmlns:tptz="http://www.onvif.org/ver20/ptz/wsdl"/></s:Body></s:Envelope>`)
			case req.Body.Stop != nil:
				calls.stop = req.Body.Stop
				fmt.Fprint(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><tptz:StopResponse xmlns:tptz="http://www.onvif.org/ver20/ptz/wsdl"/></s:Body></s:Envelope>`)
			default:
				t.Errorf("unexpected PTZ request")
				http.Error(w, "unexpected", http.StatusBadRequest)
			}
		default:
			t.Errorf("unexpected path %q", r.URL.Path)
			http.Error(w, "unexpected", http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, calls
}

// useServer points discovery at srv for the length of the test.
func useServer(t *testing.T, srv *httptest.Server) *url.URL {
	t.Helper()
	old := onvifPorts
	t.Cleanup(func() { onvifPorts = old })
	u, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	onvifPorts = []string{u.Port()}
	return u
}

// TestOpenPTZMoveStop opens a camera that can move, then pans, tilts and stops.
func TestOpenPTZMoveStop(t *testing.T) {
	srv, calls := ptzServer(t, true)
	u := useServer(t, srv)
	login := Login{Username: "admin", Password: "secret"}

	p, err := OpenPTZ(context.Background(), u.Hostname(), login)
	if err != nil {
		t.Fatal(err)
	}
	if p.profile != "profile-1" || p.endpoint != srv.URL+"/onvif/ptz_service" {
		t.Fatalf("opened %q at %q", p.profile, p.endpoint)
	}

	if err := p.Move(context.Background(), 0.5, -0.25); err != nil {
		t.Fatal(err)
	}
	m := calls.move
	if m == nil || m.ProfileToken != "profile-1" || m.Velocity.PanTilt.X != 0.5 || m.Velocity.PanTilt.Y != -0.25 || m.Timeout != "PT2S" {
		t.Fatalf("move sent %+v", m)
	}

	if err := p.Stop(context.Background()); err != nil {
		t.Fatal(err)
	}
	if s := calls.stop; s == nil || s.ProfileToken != "profile-1" || !s.PanTilt || !s.Zoom {
		t.Fatalf("stop sent %+v", s)
	}
}

// TestOpenPTZErrors checks the two ways opening can fail: a refused login and
// a camera that cannot move.
func TestOpenPTZErrors(t *testing.T) {
	t.Run("refused", func(t *testing.T) {
		srv, _ := ptzServer(t, true)
		u := useServer(t, srv)
		_, err := OpenPTZ(context.Background(), u.Hostname(), Login{Username: "admin", Password: "wrong"})
		if !errors.Is(err, ErrRefused) {
			t.Fatalf("wrong password: %v, want ErrRefused", err)
		}
	})
	t.Run("no ptz", func(t *testing.T) {
		srv, _ := ptzServer(t, false)
		u := useServer(t, srv)
		_, err := OpenPTZ(context.Background(), u.Hostname(), Login{Username: "admin", Password: "secret"})
		if !errors.Is(err, ErrNoPTZ) {
			t.Fatalf("camera without PTZ: %v, want ErrNoPTZ", err)
		}
	})
}
