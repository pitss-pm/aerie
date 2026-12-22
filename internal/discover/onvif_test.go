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
	"strings"
	"testing"
)

type onvifRequest struct {
	Header struct {
		Security struct {
			UsernameToken struct {
				Username string `xml:"Username"`
				Password struct {
					Type  string `xml:"Type,attr"`
					Value string `xml:",chardata"`
				} `xml:"Password"`
				Nonce   string `xml:"Nonce"`
				Created string `xml:"Created"`
			} `xml:"UsernameToken"`
		} `xml:"Security"`
	} `xml:"Header"`
	Body struct {
		GetProfiles  *struct{} `xml:"GetProfiles"`
		GetStreamUri *struct {
			ProfileToken string `xml:"ProfileToken"`
		} `xml:"GetStreamUri"`
	} `xml:"Body"`
}

// onvifServer pretends to be a camera: it checks the WS-UsernameToken password
// digest and answers the media requests, or NotAuthorized.
func onvifServer(t *testing.T, user, password, profile, stream string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req onvifRequest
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
		sum := sha1.Sum([]byte(string(nonce) + tok.Created + password))
		want := base64.StdEncoding.EncodeToString(sum[:])
		if !strings.HasSuffix(tok.Password.Type, "#PasswordDigest") {
			t.Errorf("password type %q", tok.Password.Type)
		}
		w.Header().Set("Content-Type", "application/soap+xml; charset=utf-8")
		if tok.Username != user || tok.Password.Value != want {
			fmt.Fprint(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>ter:NotAuthorized</s:Value></s:Subcode></s:Code><s:Reason><s:Text xml:lang="en">NotAuthorized</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>`)
			return
		}
		switch {
		case req.Body.GetProfiles != nil:
			fmt.Fprintf(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><trt:GetProfilesResponse xmlns:trt="http://www.onvif.org/ver10/media/wsdl"><trt:Profiles token=%q fixed="true"/></trt:GetProfilesResponse></s:Body></s:Envelope>`, profile)
		case req.Body.GetStreamUri != nil:
			if got := req.Body.GetStreamUri.ProfileToken; got != profile {
				t.Errorf("asked for profile %q, want %q", got, profile)
			}
			fmt.Fprintf(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><trt:GetStreamUriResponse xmlns:trt="http://www.onvif.org/ver10/media/wsdl"><trt:MediaUri><tt:Uri xmlns:tt="http://www.onvif.org/ver10/schema">%s</tt:Uri></trt:MediaUri></trt:GetStreamUriResponse></s:Body></s:Envelope>`, stream)
		default:
			t.Errorf("unexpected request body")
			http.Error(w, "unexpected", http.StatusBadRequest)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestStreamAddress(t *testing.T) {
	old := onvifPorts
	t.Cleanup(func() { onvifPorts = old })

	srv := onvifServer(t, "admin", "secret", "profile-1", "rtsp://10.0.0.9:554/live/main")
	u, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	onvifPorts = []string{u.Port()}

	login := Login{Username: "admin", Password: "secret"}
	got, err := streamAddress(context.Background(), u.Hostname(), login)
	if err != nil {
		t.Fatal(err)
	}
	if got.String() != "rtsp://10.0.0.9:554/live/main" {
		t.Fatalf("stream address %q", got)
	}

	// The digest is checked: a wrong password is refused, not retried.
	login.Password = "wrong"
	if _, err := streamAddress(context.Background(), u.Hostname(), login); !errors.Is(err, ErrRefused) {
		t.Fatalf("wrong password: %v, want ErrRefused", err)
	}
}
