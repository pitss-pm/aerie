package api

import (
	"errors"
	"net/http"

	"aerie/internal/backup"
	"aerie/internal/camdb"
	"aerie/internal/node"
	"aerie/internal/redact"
)

// noCameraDB fails the request when this node keeps no camera database (which
// needs a settings_file). It reports whether it did.
func (a *nvrAPI) noCameraDB(w http.ResponseWriter, db any) bool {
	nilDB := db == nil
	switch v := db.(type) {
	case *camdb.DB:
		nilDB = v == nil
	case *backup.Service:
		nilDB = v == nil
	}
	if nilDB {
		fail(w, http.StatusNotImplemented, "This node keeps no camera database. Set node.settings_file to enable it.")
	}
	return nilDB
}

// cameraKeys reports which cameras have a device key, and that key's device id
// (never the secret local key itself).
func (a *nvrAPI) cameraKeys(w http.ResponseWriter, _ *http.Request) {
	db := a.s.n.Cameras()
	if a.noCameraDB(w, db) {
		return
	}
	keys, err := db.Keys()
	if err != nil {
		fail(w, http.StatusInternalServerError, redact.String(err.Error()))
		return
	}
	out := map[string]map[string]any{}
	for name, k := range keys {
		out[name] = map[string]any{"set": true, "device_id": k.DeviceID}
	}
	writeJSON(w, map[string]any{"keys": out})
}

// putCameraKey records a camera's device credentials (such as a Tuya device id
// and local key) in the database, where they stay out of any YAML export.
func (a *nvrAPI) putCameraKey(w http.ResponseWriter, r *http.Request) {
	db := a.s.n.Cameras()
	if !a.secured(w) || a.noCameraDB(w, db) {
		return
	}
	var f struct {
		DeviceID string `json:"device_id"`
		LocalKey string `json:"local_key"`
	}
	if !a.readJSON(w, r, &f) {
		return
	}
	if err := db.SetKey(r.PathValue("name"), camdb.Key{DeviceID: f.DeviceID, LocalKey: f.LocalKey}); err != nil {
		fail(w, http.StatusBadRequest, redact.String(err.Error()))
		return
	}
	writeJSON(w, map[string]any{"success": true})
}

// deleteCameraKey removes a camera's device credentials.
func (a *nvrAPI) deleteCameraKey(w http.ResponseWriter, r *http.Request) {
	db := a.s.n.Cameras()
	if !a.secured(w) || a.noCameraDB(w, db) {
		return
	}
	if err := db.ClearKey(r.PathValue("name")); err != nil {
		fail(w, http.StatusInternalServerError, redact.String(err.Error()))
		return
	}
	writeJSON(w, map[string]any{"success": true})
}

// writeConfigYAML writes the current configuration back to the file the node
// was started from. It applies only at the next restart.
func (a *nvrAPI) writeConfigYAML(w http.ResponseWriter, _ *http.Request) {
	if !a.secured(w) {
		return
	}
	path, err := a.s.n.WriteConfigYAML()
	switch {
	case errors.Is(err, node.ErrNoConfigFile):
		fail(w, http.StatusBadRequest, err.Error())
	case err != nil:
		fail(w, http.StatusInternalServerError, redact.String(err.Error()))
	default:
		writeJSON(w, map[string]any{"success": true, "path": path,
			"note": "The file was updated. It takes effect the next time Aerie restarts."})
	}
}

// --- backups ---

// backupStore returns the storage backend for backups, or fails the request
// when none can be used.
func (a *nvrAPI) backupStore(w http.ResponseWriter) (backup.Store, bool) {
	lib, err := a.s.n.Archive().Library()
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "No storage backend is configured, so there is nowhere to keep a backup.")
		return nil, false
	}
	return lib, true
}

func (a *nvrAPI) listBackups(w http.ResponseWriter, _ *http.Request) {
	svc := a.s.n.Backups()
	if a.noCameraDB(w, svc) {
		return
	}
	recs, err := svc.List()
	if err != nil {
		fail(w, http.StatusInternalServerError, redact.String(err.Error()))
		return
	}
	if recs == nil {
		recs = []backup.Record{}
	}
	writeJSON(w, map[string]any{"backups": recs})
}

func (a *nvrAPI) createBackup(w http.ResponseWriter, r *http.Request) {
	svc := a.s.n.Backups()
	if !a.secured(w) || a.noCameraDB(w, svc) {
		return
	}
	store, ok := a.backupStore(w)
	if !ok {
		return
	}
	rec, err := svc.Create(r.Context(), store)
	if err != nil {
		fail(w, http.StatusBadGateway, "The backup could not be made: "+redact.String(err.Error()))
		return
	}
	writeJSON(w, rec)
}

func (a *nvrAPI) restoreBackup(w http.ResponseWriter, r *http.Request) {
	svc := a.s.n.Backups()
	if !a.secured(w) || a.noCameraDB(w, svc) {
		return
	}
	store, ok := a.backupStore(w)
	if !ok {
		return
	}
	res, err := svc.Restore(r.Context(), store, r.PathValue("id"))
	switch {
	case errors.Is(err, backup.ErrNotFound):
		fail(w, http.StatusNotFound, "No such backup.")
	case errors.Is(err, backup.ErrCorrupt):
		fail(w, http.StatusUnprocessableEntity, "The backup failed its checks and was not restored: "+redact.String(err.Error()))
	case err != nil:
		fail(w, http.StatusBadGateway, "The backup could not be restored: "+redact.String(err.Error()))
	default:
		writeJSON(w, res)
	}
}

func (a *nvrAPI) deleteBackup(w http.ResponseWriter, r *http.Request) {
	svc := a.s.n.Backups()
	if !a.secured(w) || a.noCameraDB(w, svc) {
		return
	}
	// Delete tolerates storage being unavailable: it still clears the index.
	store, _ := a.s.n.Archive().Library()
	err := svc.Delete(r.Context(), store, r.PathValue("id"))
	switch {
	case errors.Is(err, backup.ErrNotFound):
		fail(w, http.StatusNotFound, "No such backup.")
	case err != nil:
		fail(w, http.StatusBadGateway, redact.String(err.Error()))
	default:
		writeJSON(w, map[string]any{"success": true})
	}
}
