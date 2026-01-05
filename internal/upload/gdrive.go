package upload

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"aerie/internal/config"
)

const folderType = "application/vnd.google-apps.folder"

// gDrive uploads to Google Drive, which addresses files by id rather than
// path: the folders of a key are looked up or created once and remembered.
type gDrive struct {
	auth *tokenSource
	api  string // https://www.googleapis.com
	root string

	mu      sync.Mutex // serialises folder creation
	folders map[string]string
}

func newGDrive(c config.OAuthDrive) *gDrive {
	root := c.FolderID
	if root == "" {
		root = "root"
	}
	return &gDrive{
		auth:    &tokenSource{url: "https://oauth2.googleapis.com/token", cfg: c, client: &http.Client{}},
		api:     "https://www.googleapis.com",
		root:    root,
		folders: map[string]string{},
	}
}

func (g *gDrive) Name() string { return "gdrive" }

func (g *gDrive) Put(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) error {
	_, err := g.PutRef(ctx, key, r, size, meta)
	return err
}

// PutRef uploads and returns the new file's id.
func (g *gDrive) PutRef(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) (string, error) {
	dir, name := path.Split(key)
	parent, err := g.folder(ctx, strings.Trim(dir, "/"))
	if err != nil {
		return "", err
	}
	return g.create(ctx, parent, name, "video/mp2t", r, size, meta)
}

// create uses a resumable session, as multipart uploads stop at 5 MB.
func (g *gDrive) create(ctx context.Context, parent, name, mime string, r io.Reader, size int64, props map[string]string) (string, error) {
	body, err := json.Marshal(map[string]any{"name": name, "parents": []string{parent}, "appProperties": props})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.api+"/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json; charset=UTF-8")
	req.Header.Set("X-Upload-Content-Type", mime)
	h, err := g.auth.send(req, nil)
	if err != nil {
		if statusOf(err) == http.StatusNotFound {
			g.forget() // a remembered folder was deleted
		}
		return "", err
	}
	req, err = http.NewRequestWithContext(ctx, http.MethodPut, h.Get("Location"), r)
	if err != nil {
		return "", err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", mime)
	var file struct {
		ID string `json:"id"`
	}
	_, err = g.auth.send(req, &file)
	return file.ID, err
}

// settingsFile finds the newest settings file, or "".
func (g *gDrive) settingsFile(ctx context.Context) (string, error) {
	q := url.Values{"q": {"appProperties has { key='AerieKind' and value='settings' } and trashed = false"},
		"orderBy": {"modifiedTime desc"}, "pageSize": {"1"}, "fields": {"files(id)"},
		"supportsAllDrives": {"true"}, "includeItemsFromAllDrives": {"true"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.api+"/drive/v3/files?"+q.Encode(), nil)
	if err != nil {
		return "", err
	}
	var res struct {
		Files []struct {
			ID string `json:"id"`
		} `json:"files"`
	}
	if _, err := g.auth.send(req, &res); err != nil || len(res.Files) == 0 {
		return "", err
	}
	return res.Files[0].ID, nil
}

func (g *gDrive) LoadSettings(ctx context.Context) ([]byte, error) {
	id, err := g.settingsFile(ctx)
	if err != nil || id == "" {
		return nil, err
	}
	body, err := g.Open(ctx, id)
	if err != nil {
		return nil, err
	}
	defer body.Close()
	return io.ReadAll(io.LimitReader(body, 1<<20))
}

func (g *gDrive) SaveSettings(ctx context.Context, b []byte) error {
	id, err := g.settingsFile(ctx)
	if err != nil {
		return err
	}
	if id == "" {
		_, err = g.create(ctx, g.root, "aerie-settings.json", "application/json", bytes.NewReader(b), int64(len(b)), map[string]string{"AerieKind": "settings"})
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, g.api+"/upload/drive/v3/files/"+url.PathEscape(id)+"?uploadType=media&supportsAllDrives=true", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	_, err = g.auth.send(req, nil)
	return err
}

// List reports Aerie's recordings created after from, newest first. The
// drive.file scope limits this to files that this app made.
func (g *gDrive) List(ctx context.Context, from time.Time, page func([]Object) error) error {
	filter := "mimeType = 'video/mp2t' and trashed = false"
	if !from.IsZero() { // Drive rejects dates as early as Go's zero time
		filter += " and createdTime > '" + from.UTC().Format(time.RFC3339) + "'"
	}
	q := url.Values{
		"q":                 {filter},
		"orderBy":           {"createdTime desc"},
		"pageSize":          {"1000"},
		"fields":            {"nextPageToken,files(id,size,appProperties)"},
		"supportsAllDrives": {"true"}, "includeItemsFromAllDrives": {"true"},
	}
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.api+"/drive/v3/files?"+q.Encode(), nil)
		if err != nil {
			return err
		}
		var res struct {
			NextPageToken string `json:"nextPageToken"`
			Files         []struct {
				ID            string            `json:"id"`
				Size          int64             `json:"size,string"`
				AppProperties map[string]string `json:"appProperties"`
			} `json:"files"`
		}
		if _, err := g.auth.send(req, &res); err != nil {
			return err
		}
		var out []Object
		for _, f := range res.Files {
			// Anything without Aerie's own labels is not a recording.
			start, err1 := time.Parse(time.RFC3339Nano, f.AppProperties["Start"])
			end, err2 := time.Parse(time.RFC3339Nano, f.AppProperties["End"])
			if cam := f.AppProperties["Camera"]; cam != "" && err1 == nil && err2 == nil {
				o := Object{Camera: cam, Start: start, End: end, Size: f.Size, Ref: f.ID}
				if n, err := strconv.Atoi(f.AppProperties["Motion"]); err == nil && n >= 0 {
					o.Motion, o.Analysed = n, true
				}
				out = append(out, o)
			}
		}
		if err := page(out); err != nil {
			return err
		}
		if res.NextPageToken == "" {
			return nil
		}
		q.Set("pageToken", res.NextPageToken)
	}
}

func (g *gDrive) Open(ctx context.Context, ref string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.api+"/drive/v3/files/"+url.PathEscape(ref)+"?alt=media&supportsAllDrives=true", nil)
	if err != nil {
		return nil, err
	}
	return g.auth.open(req)
}

// Delete removes a file for good: the bin would still count against the quota.
func (g *gDrive) Delete(ctx context.Context, ref string) error {
	if ref == "" {
		return errors.New("gdrive: no file id")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, g.api+"/drive/v3/files/"+url.PathEscape(ref)+"?supportsAllDrives=true", nil)
	if err != nil {
		return err
	}
	_, err = g.auth.send(req, nil)
	if statusOf(err) == http.StatusNotFound {
		return nil // already gone
	}
	return err
}

func (g *gDrive) Quota(ctx context.Context) (total, used int64, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.api+"/drive/v3/about?fields=storageQuota(limit,usage)", nil)
	if err != nil {
		return 0, 0, err
	}
	var res struct {
		StorageQuota struct {
			Limit int64 `json:"limit,string"`
			Usage int64 `json:"usage,string"`
		} `json:"storageQuota"`
	}
	_, err = g.auth.send(req, &res)
	return res.StorageQuota.Limit, res.StorageQuota.Usage, err
}

func (g *gDrive) forget() {
	g.mu.Lock()
	defer g.mu.Unlock()
	clear(g.folders)
}

// folder returns the id of the folder at dir below the root.
func (g *gDrive) folder(ctx context.Context, dir string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	id, at := g.root, ""
	if dir == "" {
		return id, nil
	}
	for _, name := range strings.Split(dir, "/") {
		at += "/" + name
		if known, ok := g.folders[at]; ok {
			id = known
			continue
		}
		child, err := g.findOrCreate(ctx, id, name)
		if err != nil {
			return "", err
		}
		g.folders[at], id = child, child
	}
	return id, nil
}

func (g *gDrive) findOrCreate(ctx context.Context, parent, name string) (string, error) {
	quote := strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace
	q := url.Values{
		"q": {"name = '" + quote(name) + "' and '" + quote(parent) + "' in parents and mimeType = '" + folderType + "' and trashed = false"},
		// Nodes that raced to create a folder all settle on the oldest.
		"orderBy":                   {"createdTime"},
		"fields":                    {"files(id)"},
		"supportsAllDrives":         {"true"},
		"includeItemsFromAllDrives": {"true"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.api+"/drive/v3/files?"+q.Encode(), nil)
	if err != nil {
		return "", err
	}
	var list struct {
		Files []struct {
			ID string `json:"id"`
		} `json:"files"`
	}
	if _, err := g.auth.send(req, &list); err != nil {
		return "", err
	}
	if len(list.Files) > 0 {
		return list.Files[0].ID, nil
	}
	body, err := json.Marshal(map[string]any{"name": name, "parents": []string{parent}, "mimeType": folderType})
	if err != nil {
		return "", err
	}
	req, err = http.NewRequestWithContext(ctx, http.MethodPost, g.api+"/drive/v3/files?fields=id&supportsAllDrives=true", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json; charset=UTF-8")
	var created struct {
		ID string `json:"id"`
	}
	_, err = g.auth.send(req, &created)
	return created.ID, err
}
