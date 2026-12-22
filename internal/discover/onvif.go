package discover

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Login is the account cameras accept for ONVIF, which tells where each one
// streams. Some cameras stream at an address of their own, which cannot be
// guessed from another camera's.
type Login struct {
	Username, Password string
}

// onvifPorts are where cameras commonly serve ONVIF.
var onvifPorts = []string{"8000", "80", "8899", "2020"}

// ErrRefused means a camera did not take the ONVIF login.
var ErrRefused = errors.New("refused the ONVIF login")

// streamAddress asks a camera over ONVIF where its video is. The password
// itself is never sent, only a digest of it.
func streamAddress(ctx context.Context, host string, login Login) (*url.URL, error) {
	client := &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	var last error = errors.New("has no ONVIF service")
	for _, port := range onvifPorts {
		endpoint := "http://" + net.JoinHostPort(host, port) + "/onvif/media_service"
		var profiles struct {
			List []struct {
				Token string `xml:"token,attr"`
			} `xml:"Body>GetProfilesResponse>Profiles"`
		}
		if err := soap(ctx, client, endpoint, login, `<trt:GetProfiles/>`, &profiles); err != nil {
			if errors.Is(err, ErrRefused) {
				return nil, err
			}
			continue
		}
		if len(profiles.List) == 0 {
			continue
		}
		var token bytes.Buffer
		xml.EscapeText(&token, []byte(profiles.List[0].Token))
		var stream struct {
			URI string `xml:"Body>GetStreamUriResponse>MediaUri>Uri"`
		}
		if err := soap(ctx, client, endpoint, login, `<trt:GetStreamUri><trt:StreamSetup><tt:Stream>RTP-Unicast</tt:Stream><tt:Transport><tt:Protocol>RTSP</tt:Protocol></tt:Transport></trt:StreamSetup><trt:ProfileToken>`+token.String()+`</trt:ProfileToken></trt:GetStreamUri>`, &stream); err != nil {
			last = err
			continue
		}
		if u, ok := parse(strings.TrimSpace(stream.URI)); ok {
			return u, nil
		}
	}
	return nil, last
}

func soap(ctx context.Context, client *http.Client, endpoint string, login Login, body string, out any) error {
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	created := time.Now().UTC().Format("2006-01-02T15:04:05Z")
	digest := sha1.Sum([]byte(string(nonce) + created + login.Password))
	var user bytes.Buffer
	xml.EscapeText(&user, []byte(login.Username))
	const wss = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-"
	envelope := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">`+
		`<s:Header><w:Security xmlns:w="%[1]swssecurity-secext-1.0.xsd" xmlns:u="%[1]swssecurity-utility-1.0.xsd"><w:UsernameToken><w:Username>%[2]s</w:Username>`+
		`<w:Password Type="%[1]susername-token-profile-1.0#PasswordDigest">%[3]s</w:Password><w:Nonce>%[4]s</w:Nonce><u:Created>%[5]s</u:Created>`+
		`</w:UsernameToken></w:Security></s:Header><s:Body>%[6]s</s:Body></s:Envelope>`,
		wss, user.String(), base64.StdEncoding.EncodeToString(digest[:]), base64.StdEncoding.EncodeToString(nonce), created, body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(envelope))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/soap+xml; charset=utf-8")
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}
	if res.StatusCode == http.StatusUnauthorized || bytes.Contains(b, []byte("NotAuthorized")) {
		return ErrRefused
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("ONVIF: %s", res.Status)
	}
	return xml.Unmarshal(b, out)
}
