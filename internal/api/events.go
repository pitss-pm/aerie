package api

import (
	"math"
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

func firstList(q ...string) []string {
	for _, v := range q {
		if l := splitList(v); len(l) > 0 {
			return l
		}
	}
	return nil
}

// parseUnit reads a score bound in 0..1. A value outside is clamped; a value
// that is not a number is ignored.
func parseUnit(s string) *float64 {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	v = math.Max(0, math.Min(1, v))
	return &v
}

// parseFlag reads a yes/no query value: 1/0, true/false, yes/no, on/off.
func parseFlag(s string) *bool {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "1", "true", "yes", "on":
		v := true
		return &v
	case "0", "false", "no", "off":
		v := false
		return &v
	}
	return nil
}

// parseSort reads "field:order" or just a field. Unknown fields keep the
// newest-first default.
func parseSort(s string) (field, order string) {
	field, order = "time", "desc"
	if s == "" {
		return
	}
	rawField, rawOrder, _ := strings.Cut(s, ":")
	switch rawField {
	case "time", "score", "camera", "label":
		field = rawField
	default:
		return
	}
	if rawOrder == "asc" || rawOrder == "desc" {
		order = rawOrder
	} else if field == "camera" || field == "label" {
		order = "asc"
	}
	return
}

// eventFilter reads the query of /api/events, as the UI has it.
func (a *nvrAPI) eventFilter(r *http.Request) event.Filter {
	q := r.URL.Query()
	f := event.Filter{
		Cameras:   splitList(q.Get("cameras")),
		Labels:    splitList(q.Get("labels")),
		Zones:     splitList(q.Get("zones")),
		SubLabels: firstList(q.Get("sub_labels"), q.Get("sub_label"), q.Get("subLabels")),
		Face:      strings.TrimSpace(q.Get("face")),
	}
	if v := splitList(q.Get("camera")); len(v) > 0 {
		f.Cameras = append(f.Cameras, v...)
	}
	if v := splitList(q.Get("label")); len(v) > 0 {
		f.Labels = append(f.Labels, v...)
	}
	if v := splitList(q.Get("zone")); len(v) > 0 {
		f.Zones = append(f.Zones, v...)
	}
	// A camera group expands to its cameras. A group that does not exist
	// matches nothing rather than everything.
	if names := append(splitList(q.Get("groups")), splitList(q.Get("group"))...); len(names) > 0 {
		groups := a.conf().CameraGroups()
		var resolved []string
		for _, name := range names {
			resolved = append(resolved, groups[name]...)
		}
		if len(resolved) > 0 {
			f.Cameras = append(f.Cameras, resolved...)
		} else if len(f.Cameras) == 0 {
			f.Cameras = []string{"\x00unknown-group"}
		}
	}
	f.After, _ = strconv.ParseFloat(q.Get("after"), 64)
	f.Before, _ = strconv.ParseFloat(q.Get("before"), 64)
	f.MinScore = parseUnit(q.Get("min_score"))
	f.MaxScore = parseUnit(q.Get("max_score"))
	f.HasClip = parseFlag(q.Get("has_clip"))
	f.HasSnapshot = parseFlag(q.Get("has_snapshot"))
	f.SortField, f.SortOrder = parseSort(q.Get("sort"))
	if v, err := strconv.Atoi(q.Get("offset")); err == nil && v > 0 {
		f.Offset = v
	}
	f.Limit = 100
	if v, err := strconv.Atoi(q.Get("limit")); err == nil && v > 0 {
		f.Limit = v
	}
	return f
}

// listEvents answers GET /api/events. The body stays the array the UI has
// always read; X-Total-Count carries how many events match before paging.
func (a *nvrAPI) listEvents(w http.ResponseWriter, r *http.Request) {
	f := a.eventFilter(r)
	list, total := a.s.n.Events().ListPage(f)
	w.Header().Set("X-Total-Count", strconv.Itoa(total))
	w.Header().Set("X-Offset", strconv.Itoa(f.Offset))
	w.Header().Set("X-Limit", strconv.Itoa(f.Limit))
	writeJSON(w, list)
}

// subLabels answers GET /api/sub_labels with every sub-label on kept events.
func (a *nvrAPI) subLabels(w http.ResponseWriter, r *http.Request) {
	seen := map[string]bool{}
	out := []string{}
	for _, e := range a.s.n.Events().List(event.Filter{}) {
		if e.SubLabel != nil && *e.SubLabel != "" && !seen[*e.SubLabel] {
			seen[*e.SubLabel] = true
			out = append(out, *e.SubLabel)
		}
	}
	sort.Strings(out)
	writeJSON(w, out)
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

// eventSummary groups the events that pass the query filters by day, camera,
// label and zones, as the UI's activity calendar does.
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
	f := a.eventFilter(r)
	f.Offset, f.Limit = 0, 0 // the calendar counts every matching event
	groups := map[string]*group{}
	for _, e := range a.s.n.Events().List(f) {
		day := time.UnixMilli(int64(e.StartTime * 1000)).In(zone).Format("2006-01-02")
		sub := ""
		if e.SubLabel != nil {
			sub = *e.SubLabel
		}
		k := day + "|" + e.Camera + "|" + e.Label + "|" + sub + "|" + strings.Join(e.EnteredZones, ",")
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
		if out[i].Label != out[j].Label {
			return out[i].Label < out[j].Label
		}
		a, b := "", "" // the sub-labels compared here, not the API
		if out[i].SubLabel != nil {
			a = *out[i].SubLabel
		}
		if out[j].SubLabel != nil {
			b = *out[j].SubLabel
		}
		return a < b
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

// clipPadding is what an event's clip shows before and after it.
const clipPadding = 5 * time.Second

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
	from = from.Add(-clipPadding)
	if to.IsZero() {
		if e.EndTime != nil {
			to = time.UnixMilli(int64(*e.EndTime * 1000))
		} else {
			to = time.Now()
		}
	}
	a.writeClip(w, r, e.Camera, from, to.Add(clipPadding), false)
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
