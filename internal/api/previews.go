package api

import (
	"net/http"
)

// previews answers GET /api/preview/{camera}/start/{start}/end/{end}, the
// short video the playback page scrubs through. Aerie has no separate preview
// files: the playlist of the recordings is the preview, which Safari plays
// natively. The entry covers exactly the asked range, as the UI expects.
func (a *nvrAPI) previews(w http.ResponseWriter, r *http.Request) {
	cam := r.PathValue("camera")
	from, ok1 := parseTime(r.PathValue("start"))
	to, ok2 := parseTime(r.PathValue("end"))
	if !ok1 || !ok2 || !to.After(from) {
		fail(w, http.StatusBadRequest, "Invalid time range.")
		return
	}
	cams := []string{cam}
	if cam == "all" {
		cams = a.conf().Cameras
	} else if !a.conf().Known(cam) {
		fail(w, http.StatusNotFound, "No such camera.")
		return
	}
	out := []map[string]any{}
	for _, c := range cams {
		if len(a.pieces(c, from, to)) == 0 {
			continue
		}
		out = append(out, map[string]any{
			"camera": c,
			"src":    "/vod/" + c + "/start/" + r.PathValue("start") + "/end/" + r.PathValue("end") + "/master.m3u8",
			"type":   "application/vnd.apple.mpegurl",
			"start":  float64(from.UnixMilli()) / 1000,
			"end":    float64(to.UnixMilli()) / 1000,
		})
	}
	if len(out) == 0 {
		fail(w, http.StatusNotFound, "No previews found.")
		return
	}
	writeJSON(w, out)
}

// previewAt answers the frame the UI asks for in the current hour:
// /api/preview/preview_{camera}-{frame}.webp/thumbnail.webp. There are no
// stored preview frames, so it says there is none.
func (a *nvrAPI) previewAt(w http.ResponseWriter, _ *http.Request) {
	fail(w, http.StatusNotFound, "No preview frame is kept.")
}
