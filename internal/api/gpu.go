package api

import "net/http"

// getGPU tells what ffmpeg and the detector run on, and why.
func (a *nvrAPI) getGPU(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, a.s.n.GPUStatus(r.Context()))
}

// putGPU chooses the graphics card for all cameras and, in cameras, for single
// ones by name; those left out keep theirs, and "" follows the rest. It answers once the card has been tried;
// one that does not work is not an error, as the CPU takes over.
func (a *nvrAPI) putGPU(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Mode    string            `json:"mode"`
		Cameras map[string]string `json:"cameras"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	a.settingResult(w, a.s.n.SetGPU(r.Context(), f.Mode, f.Cameras))
}
