package upload

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf16"

	"aerie/internal/config"
)

// oneDrive uploads through Microsoft Graph. Addressing a file by path
// creates the folders on the way.
type oneDrive struct {
	auth  *tokenSource
	api   string // https://graph.microsoft.com/v1.0
	drive string
}

func newOneDrive(c config.OAuthDrive) *oneDrive {
	tenant := c.Tenant
	if tenant == "" {
		tenant = "common"
	}
	drive := "/me/drive"
	if c.DriveID != "" {
		drive = "/drives/" + url.PathEscape(c.DriveID)
	}
	return &oneDrive{
		auth:  &tokenSource{url: "https://login.microsoftonline.com/" + url.PathEscape(tenant) + "/oauth2/v2.0/token", cfg: c, client: &http.Client{}},
		api:   "https://graph.microsoft.com/v1.0",
		drive: drive,
	}
}

func (o *oneDrive) Name() string { return "onedrive" }

func (o *oneDrive) Put(ctx context.Context, key string, r io.Reader, size int64, _ map[string]string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, o.api+o.drive+"/root:/"+escapePath(key)+":/content", r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "video/mp2t")
	_, err = o.auth.send(req, nil)
	return err
}

// dropbox uploads with files/upload, which creates folders on the way.
type dropbox struct {
	auth *tokenSource
	api  string // https://content.dropboxapi.com
}

func newDropbox(c config.OAuthDrive) *dropbox {
	return &dropbox{
		auth: &tokenSource{url: "https://api.dropboxapi.com/oauth2/token", cfg: c, client: &http.Client{}},
		api:  "https://content.dropboxapi.com",
	}
}

func (d *dropbox) Name() string { return "dropbox" }

func (d *dropbox) Put(ctx context.Context, key string, r io.Reader, size int64, _ map[string]string) error {
	arg, err := json.Marshal(map[string]any{"path": "/" + key, "mode": "overwrite", "mute": true})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.api+"/2/files/upload", r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Dropbox-API-Arg", asciiJSON(arg))
	_, err = d.auth.send(req, nil)
	return err
}

// asciiJSON escapes non-ASCII characters so JSON can travel in a header.
func asciiJSON(b []byte) string {
	var s strings.Builder
	for _, r := range string(b) {
		switch {
		case r < 0x7f:
			s.WriteRune(r)
		case r > 0xffff:
			hi, lo := utf16.EncodeRune(r)
			fmt.Fprintf(&s, `\u%04x\u%04x`, hi, lo)
		default:
			fmt.Fprintf(&s, `\u%04x`, r)
		}
	}
	return s.String()
}
