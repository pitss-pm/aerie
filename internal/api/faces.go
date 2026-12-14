package api

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"math"
	"mime"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"aerie/internal/event"
	"aerie/internal/faces"
)

// readFaceJSON decodes a face library request. Enrolling sends a picture as
// base64 inside the JSON body, so the limit is larger than for other settings.
func (a *nvrAPI) readFaceJSON(w http.ResponseWriter, r *http.Request, v any, limit int64) bool {
	if t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); t != "application/json" {
		fail(w, http.StatusUnsupportedMediaType, "Send JSON")
		return false
	}
	d := json.NewDecoder(io.LimitReader(r.Body, limit))
	if err := d.Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "Invalid request")
		return false
	}
	return true
}

// decodeFaceImage accepts a data URL (data:image/jpeg;base64,...) or plain
// base64 JPEG/PNG bytes.
func decodeFaceImage(s string) ([]byte, error) {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "data:") {
		if i := strings.IndexByte(s, ','); i >= 0 {
			s = s[i+1:]
		}
	}
	s = strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return -1
		}
		return r
	}, s)
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		b, err = base64.RawStdEncoding.DecodeString(s)
		if err != nil {
			return nil, err
		}
	}
	return b, nil
}

// listFaces answers GET /api/aerie/faces: known people first, then unknown
// clusters, most recently seen first within each.
func (a *nvrAPI) listFaces(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]any{"people": a.s.n.FaceLibrary().List()})
}

// faceRecording is one kept event of a person.
type faceRecording struct {
	EventID      string   `json:"event_id"`
	Camera       string   `json:"camera"`
	StartTime    float64  `json:"start_time"`
	EndTime      *float64 `json:"end_time"`
	Score        float64  `json:"score"`
	Label        string   `json:"label"`
	ThumbnailURL string   `json:"thumbnail_url"`
	SnapshotURL  string   `json:"snapshot_url"`
	ClipURL      string   `json:"clip_url"`
	VODURL       string   `json:"vod_url"`
}

// recordingOf turns a kept event into the face library's recording entry.
func recordingOf(e event.Event) faceRecording {
	end := e.StartTime
	if e.EndTime != nil {
		end = *e.EndTime
	}
	from := e.StartTime - 4
	to := math.Max(e.StartTime+1, end+4)
	three := func(v float64) string { return strconv.FormatFloat(v, 'f', 3, 64) }
	base := "/api/events/" + e.ID
	return faceRecording{
		EventID: e.ID, Camera: e.Camera, StartTime: e.StartTime, EndTime: e.EndTime, Score: e.Score, Label: e.Label,
		ThumbnailURL: base + "/thumbnail.jpg", SnapshotURL: base + "/snapshot.jpg", ClipURL: base + "/clip.mp4",
		VODURL: "/vod/" + e.Camera + "/start/" + three(from) + "/end/" + three(to) + "/index.m3u8",
	}
}

// getFace answers GET /api/aerie/faces/{id} with the person, the cameras
// they were seen on recently and the recordings (kept events) they are in.
func (a *nvrAPI) getFace(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	lib := a.s.n.FaceLibrary()
	person, ok := lib.Summary(id)
	if !ok {
		fail(w, http.StatusNotFound, "Person not found.")
		return
	}
	sens := a.s.n.Extras().Sensitivity.Effective()
	live := lib.Live(id, time.Now(), time.Duration(sens.PeopleWindowSeconds)*time.Second)
	recordings := []faceRecording{}
	for _, eventID := range lib.EventIDs(id) {
		e, ok := a.s.n.Events().Get(eventID)
		if !ok {
			continue
		}
		recordings = append(recordings, recordingOf(e))
	}
	sort.SliceStable(recordings, func(i, j int) bool {
		if recordings[i].StartTime != recordings[j].StartTime {
			return recordings[i].StartTime > recordings[j].StartTime
		}
		return recordings[i].EventID > recordings[j].EventID
	})
	writeJSON(w, map[string]any{"person": person, "live": live, "recordings": recordings})
}

// faceThumbnail answers GET /api/aerie/faces/{id}/thumbnail.jpg.
func (a *nvrAPI) faceThumbnail(w http.ResponseWriter, r *http.Request) {
	b, ok := a.s.n.FaceLibrary().Thumbnail(r.PathValue("id"))
	if !ok {
		fail(w, http.StatusNotFound, "No picture for this person.")
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Write(b)
}

// enrollFace answers POST /api/aerie/faces. With an image it detects the
// best face, embeds it and creates a known person. With face_id it names an
// existing cluster (same as PUT).
func (a *nvrAPI) enrollFace(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Name   string `json:"name"`
		Image  string `json:"image"`
		FaceID string `json:"face_id"`
	}
	if !a.readFaceJSON(w, r, &f, 16<<20) {
		return
	}
	name := strings.TrimSpace(f.Name)
	if name == "" {
		fail(w, http.StatusBadRequest, "A name is required.")
		return
	}
	switch {
	case f.Image != "":
		raw, err := decodeFaceImage(f.Image)
		if err != nil {
			fail(w, http.StatusBadRequest, "The image could not be read.")
			return
		}
		img, err := faces.DecodeImage(raw)
		if err != nil {
			fail(w, http.StatusBadRequest, "The image could not be read.")
			return
		}
		gray, gw, gh := faces.GrayOf(img)
		sens := a.s.n.Extras().Sensitivity.Effective()
		dets := faces.DetectGray(gray, gw, gh, sens.FaceMinSize)
		if len(dets) == 0 {
			fail(w, http.StatusBadRequest, "No face was found in the image.")
			return
		}
		// Detections are sorted strongest first; its box is the enrolled face.
		best := dets[0]
		emb := faces.EmbedGray(gray, gw, gh, best.Box)
		if len(emb) == 0 {
			fail(w, http.StatusBadRequest, "No face could be read from the image.")
			return
		}
		thumb := faces.ThumbnailGray(gray, gw, gh, best.Box, faces.ThumbnailSize)
		p := a.s.n.EnrollFace(name, emb, thumb, time.Now())
		writeJSON(w, map[string]any{"person": p})
	case f.FaceID != "":
		p, ok := a.s.n.RenameFace(f.FaceID, name)
		if !ok {
			fail(w, http.StatusNotFound, "Person not found.")
			return
		}
		writeJSON(w, map[string]any{"person": p})
	default:
		fail(w, http.StatusBadRequest, "Provide an image or a face_id.")
	}
}

// renameFace answers PUT /api/aerie/faces/{id}: names a cluster and marks it
// known.
func (a *nvrAPI) renameFace(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Name string `json:"name"`
	}
	if !a.readJSON(w, r, &f) {
		return
	}
	name := strings.TrimSpace(f.Name)
	if name == "" {
		fail(w, http.StatusBadRequest, "A name is required.")
		return
	}
	p, ok := a.s.n.RenameFace(r.PathValue("id"), name)
	if !ok {
		fail(w, http.StatusNotFound, "Person not found.")
		return
	}
	writeJSON(w, map[string]any{"person": p})
}

// deleteFace answers DELETE /api/aerie/faces/{id}: the person, its
// observations and the links from events are removed.
func (a *nvrAPI) deleteFace(w http.ResponseWriter, r *http.Request) {
	if !a.s.n.DeleteFace(r.PathValue("id")) {
		fail(w, http.StatusNotFound, "Person not found.")
		return
	}
	writeJSON(w, map[string]any{"success": true})
}

// getPeople answers GET /api/aerie/people: per-camera and per-group people
// counts within the configured window. The counter is off unless switched on.
func (a *nvrAPI) getPeople(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, a.s.n.People())
}
