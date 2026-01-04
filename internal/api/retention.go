package api

import (
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"

	"aerie/internal/archive"
	"aerie/internal/redact"
)

// Aerie's own pages, which sit beside the web UI.
var (
	//go:embed web/storage.html
	storagePage []byte
	//go:embed web/menu.js
	menuScript []byte
)

func (a *nvrAPI) storagePage(w http.ResponseWriter, r *http.Request) {
	if a.s.token != "" && !a.s.session(r) {
		http.Redirect(w, r, "/login", http.StatusFound)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Security-Policy", "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'")
	w.Write(storagePage)
}

func (a *nvrAPI) menuScript(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Write(menuScript)
}

func retentionError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, archive.ErrNotReady):
		fail(w, http.StatusServiceUnavailable, "The recordings are still being listed. Try again in a moment.")
	case errors.Is(err, archive.ErrUnsupported):
		fail(w, http.StatusNotImplemented, "Aerie can only delete recordings from Google Drive and S3 storage.")
	default:
		fail(w, http.StatusBadGateway, "The storage did not accept this: "+redact.String(err.Error()))
	}
}

func (a *nvrAPI) getRetention(w http.ResponseWriter, _ *http.Request) {
	s, err := a.s.n.Archive().Settings()
	if err != nil {
		retentionError(w, err)
		return
	}
	writeJSON(w, map[string]any{"settings": s, "storage": a.s.n.Archive().Stats(), "cameras": a.cfg.Cameras})
}

func (a *nvrAPI) readRetention(w http.ResponseWriter, r *http.Request, v any) bool {
	// A plain HTML form on another site cannot send JSON.
	if t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); t != "application/json" {
		fail(w, http.StatusUnsupportedMediaType, "Send JSON")
		return false
	}
	d := json.NewDecoder(io.LimitReader(r.Body, 64<<10))
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "Invalid settings")
		return false
	}
	return true
}

func (a *nvrAPI) previewRetention(w http.ResponseWriter, r *http.Request) {
	var s archive.Settings
	if !a.readRetention(w, r, &s) {
		return
	}
	if err := s.Validate(); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	p, err := a.s.n.Archive().Preview(s)
	if err != nil {
		retentionError(w, err)
		return
	}
	writeJSON(w, p)
}

func (a *nvrAPI) putRetention(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Settings archive.Settings `json:"settings"`
		// Confirmed says that the user was told deletion is permanent.
		Confirmed bool `json:"confirmed"`
	}
	if !a.readRetention(w, r, &body) {
		return
	}
	if err := body.Settings.Validate(); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if body.Settings.Enabled && !body.Confirmed {
		fail(w, http.StatusConflict, "Permanent deletion has to be confirmed")
		return
	}
	if err := a.s.n.Archive().Save(r.Context(), body.Settings); err != nil {
		retentionError(w, err)
		return
	}
	writeJSON(w, map[string]any{"success": true})
}
