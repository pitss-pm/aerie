package upload

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"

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
	dir, name := path.Split(key)
	parent, err := g.folder(ctx, strings.Trim(dir, "/"))
	if err != nil {
		return err
	}
	// A resumable session has no size limit worth caring about here
	// (multipart stops at 5 MB).
	body, err := json.Marshal(map[string]any{"name": name, "parents": []string{parent}, "appProperties": meta})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.api+"/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json; charset=UTF-8")
	req.Header.Set("X-Upload-Content-Type", "video/mp2t")
	h, err := g.auth.send(req, nil)
	if err != nil {
		if statusOf(err) == http.StatusNotFound {
			g.forget() // a remembered folder was deleted
		}
		return err
	}
	req, err = http.NewRequestWithContext(ctx, http.MethodPut, h.Get("Location"), r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "video/mp2t")
	_, err = g.auth.send(req, nil)
	return err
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
