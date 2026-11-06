package api

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"

	"aerie/internal/archive"
	"aerie/internal/redact"
)

func retentionError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, archive.ErrNotReady):
		fail(w, http.StatusServiceUnavailable, "The recordings are still being listed. Try again in a moment.")
	case errors.Is(err, archive.ErrUnsupported):
		fail(w, http.StatusNotImplemented, "Aerie can only delete recordings from Google Drive, S3 and local disks.")
	default:
		fail(w, http.StatusBadGateway, "The storage did not accept this: "+redact.String(err.Error()))
	}
}

// retentionCameras lists the camera names retention can override. A node
// without nvr.config has no conf().Cameras, so fall back to the cameras in the
// pool, and never return a nil slice (JSON null) to the UI.
func (a *nvrAPI) retentionCameras() []string {
	cams := a.conf().Cameras
	if len(cams) == 0 {
		cams = a.s.n.Pool().CameraNames()
	}
	if cams == nil {
		return []string{}
	}
	return cams
}

func (a *nvrAPI) getRetention(w http.ResponseWriter, _ *http.Request) {
	s, err := a.s.n.Archive().Settings()
	if err != nil {
		retentionError(w, err)
		return
	}
	writeJSON(w, map[string]any{"settings": s, "storage": a.s.n.Archive().Stats(), "cameras": a.retentionCameras()})
}

func (a *nvrAPI) readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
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
	if !a.readJSON(w, r, &s) {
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
	if !a.readJSON(w, r, &body) {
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
