package api

import (
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"aerie/internal/event"
)

// splitList reads "a,b" or "all" into a list.
func splitList(s string) []string {
	if s == "" || s == "all" {
		return nil
	}
	var out []string
	for _, v := range strings.Split(s, ",") {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}

// eventFilter reads the query of /api/events, as the UI has it.
func eventFilter(r *http.Request) event.Filter {
	q := r.URL.Query()
	f := event.Filter{Cameras: splitList(q.Get("cameras")), Labels: splitList(q.Get("labels")), Zones: splitList(q.Get("zones"))}
	if v := splitList(q.Get("camera")); len(v) > 0 {
		f.Cameras = append(f.Cameras, v...)
	}
	if v := splitList(q.Get("label")); len(v) > 0 {
		f.Labels = append(f.Labels, v...)
	}
	if v := splitList(q.Get("zone")); len(v) > 0 {
		f.Zones = append(f.Zones, v...)
	}
	f.After, _ = strconv.ParseFloat(q.Get("after"), 64)
	f.Before, _ = strconv.ParseFloat(q.Get("before"), 64)
	f.Limit = 100
	if v, err := strconv.Atoi(q.Get("limit")); err == nil && v > 0 {
		f.Limit = v
	}
	return f
}

// listEvents answers GET /api/events.
func (a *nvrAPI) listEvents(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, a.s.n.Events().List(eventFilter(r)))
}

// getEvent answers GET /api/events/{id}.
func (a *nvrAPI) getEvent(w http.ResponseWriter, r *http.Request) {
	e, ok := a.s.n.Events().Get(r.PathValue("id"))
	if !ok {
		fail(w, http.StatusNotFound, "Event not found.")
		return
	}
	writeJSON(w, e)
}

// eventSummary groups the events by day, camera, label and zones, as the UI's
// summary does.
func (a *nvrAPI) eventSummary(w http.ResponseWriter, r *http.Request) {
	zone := queryZone(r)
	type group struct {
		Camera   string   `json:"camera"`
		Label    string   `json:"label"`
		SubLabel *string  `json:"sub_label"`
		Data     any      `json:"data"`
		Day      string   `json:"day"`
		Zones    []string `json:"zones"`
		Count    int      `json:"count"`
	}
	groups := map[string]*group{}
	for _, e := range a.s.n.Events().List(event.Filter{}) {
		day := time.UnixMilli(int64(e.StartTime * 1000)).In(zone).Format("2006-01-02")
		k := day + "|" + e.Camera + "|" + e.Label + "|" + strings.Join(e.EnteredZones, ",")
		g := groups[k]
		if g == nil {
			g = &group{Camera: e.Camera, Label: e.Label, SubLabel: e.SubLabel, Data: map[string]any{}, Day: day,
				Zones: append([]string{}, e.EnteredZones...)}
			groups[k] = g
		}
		g.Count++
	}
	out := make([]*group, 0, len(groups))
	for _, g := range groups {
		out = append(out, g)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Day != out[j].Day {
			return out[i].Day > out[j].Day
		}
		if out[i].Camera != out[j].Camera {
			return out[i].Camera < out[j].Camera
		}
		return out[i].Label < out[j].Label
	})
	writeJSON(w, out)
}

// eventPicture serves the thumbnail or the snapshot of an event.
func (a *nvrAPI) eventPicture(w http.ResponseWriter, r *http.Request, snapshot bool) {
	e, ok := a.s.n.Events().Get(r.PathValue("id"))
	b := e.Thumbnail
	if snapshot {
		b = e.Snapshot
	}
	if !ok || len(b) == 0 {
		fail(w, http.StatusNotFound, "No picture for this event.")
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Write(b)
}

// eventThumbnail answers GET /api/events/{id}/thumbnail.jpg.
func (a *nvrAPI) eventThumbnail(w http.ResponseWriter, r *http.Request) { a.eventPicture(w, r, false) }

// eventSnapshot answers GET /api/events/{id}/snapshot.jpg.
func (a *nvrAPI) eventSnapshot(w http.ResponseWriter, r *http.Request) { a.eventPicture(w, r, true) }

// eventClip answers GET /api/events/{id}/clip.mp4 with the recordings of the
// event as one MP4.
func (a *nvrAPI) eventClip(w http.ResponseWriter, r *http.Request) {
	e, ok := a.s.n.Events().Get(r.PathValue("id"))
	if !ok {
		fail(w, http.StatusNotFound, "Event not found.")
		return
	}
	from, to := e.ClipStart, e.ClipEnd
	if from.IsZero() {
		from = time.UnixMilli(int64(e.StartTime * 1000))
	}
	if to.IsZero() {
		if e.EndTime != nil {
			to = time.UnixMilli(int64(*e.EndTime * 1000))
		} else {
			to = time.Now()
		}
	}
	a.writeClip(w, r, e.Camera, from, to, false)
}

// deleteEvent answers DELETE /api/events/{id}.
func (a *nvrAPI) deleteEvent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !a.s.n.Events().Delete(id) {
		fail(w, http.StatusNotFound, "Event "+id+" not found.")
		return
	}
	writeJSON(w, map[string]any{"success": true, "message": "Event " + id + " deleted"})
}
