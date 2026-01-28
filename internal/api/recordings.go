package api

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // the UI asks for summaries in the viewer's time zone

	"aerie/internal/archive"
	"aerie/internal/event"
	"aerie/internal/live"
)

// maxSpan bounds how much one playlist or download may cover.
const maxSpan = 25 * time.Hour

func seconds(t time.Time) float64 { return float64(t.UnixMilli()) / 1000 }

func parseTime(s string) (time.Time, bool) {
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(f) || f < 0 || f > 1e11 {
		return time.Time{}, false
	}
	return time.UnixMilli(int64(math.Round(f * 1000))), true
}

func queryTime(r *http.Request, name string, def time.Time) time.Time {
	if t, ok := parseTime(r.URL.Query().Get(name)); ok {
		return t
	}
	return def
}

func queryZone(r *http.Request) *time.Location {
	if l, err := time.LoadLocation(strings.ReplaceAll(r.URL.Query().Get("timezone"), ",", "/")); err == nil {
		return l
	}
	return time.UTC
}

func (a *nvrAPI) recordings(w http.ResponseWriter, r *http.Request, cam string) {
	now := time.Now()
	out := []map[string]any{}
	for _, rec := range a.s.n.Archive().Range(cam, queryTime(r, "after", now.Add(-time.Hour)), queryTime(r, "before", now)) {
		out = append(out, map[string]any{
			"id": fmt.Sprintf("%.3f-%s", seconds(rec.Start), cam), "start_time": seconds(rec.Start), "end_time": seconds(rec.End),
			"duration": rec.End.Sub(rec.Start).Seconds(), "segment_size": float64(rec.Size) / mb,
			"motion": rec.Motion, "objects": 0, // objects are not detected yet
		})
	}
	writeJSON(w, out)
}

// recordingDays tells which days have recordings, for the calendar.
func (a *nvrAPI) recordingDays(w http.ResponseWriter, r *http.Request) {
	zone := queryZone(r)
	cams := a.conf().Cameras
	if q := r.URL.Query().Get("cameras"); q != "" && q != "all" {
		cams = strings.Split(q, ",")
	}
	days := map[string]bool{}
	for _, cam := range cams {
		if a.conf().Known(cam) {
			a.s.n.Archive().Each(cam, func(rec archive.Recording) { days[rec.Start.In(zone).Format("2006-01-02")] = true })
		}
	}
	writeJSON(w, days)
}

func (a *nvrAPI) recordingHours(w http.ResponseWriter, r *http.Request, cam string) {
	type hour struct {
		Hour     string `json:"hour"`
		Events   int    `json:"events"`
		Motion   int    `json:"motion"`
		Objects  int    `json:"objects"`
		Duration int    `json:"duration"`
		length   time.Duration
	}
	type day struct {
		Day    string  `json:"day"`
		Events int     `json:"events"`
		Hours  []*hour `json:"hours"`
	}
	zone := queryZone(r)
	days := []*day{}
	byHour := map[string]*hour{}
	a.s.n.Archive().Each(cam, func(rec archive.Recording) {
		t := rec.Start.In(zone)
		d, h := t.Format("2006-01-02"), t.Format("15")
		if n := len(days); n == 0 || days[n-1].Day != d {
			days = append(days, &day{Day: d})
		}
		cur := days[len(days)-1]
		if n := len(cur.Hours); n == 0 || cur.Hours[n-1].Hour != h {
			cur.Hours = append(cur.Hours, &hour{Hour: h})
		}
		last := cur.Hours[len(cur.Hours)-1]
		byHour[d+"|"+h] = last
		last.length += rec.End.Sub(rec.Start)
		last.Motion += rec.Motion
		last.Duration = int(last.length.Round(time.Second).Seconds())
	})
	// Events are what the UI marks on the timeline, per hour and day.
	for _, e := range a.s.n.Events().List(event.Filter{}) {
		t := time.UnixMilli(int64(e.StartTime * 1000)).In(zone)
		if h := byHour[t.Format("2006-01-02")+"|"+t.Format("15")]; h != nil {
			h.Events++
		}
	}
	for _, d := range days {
		for _, h := range d.Hours {
			d.Events += h.Events
		}
	}
	slices.Reverse(days) // newest first
	for _, d := range days {
		slices.Reverse(d.Hours)
	}
	writeJSON(w, days)
}

// motionActivity draws the timeline: the most motion in each stretch of scale
// seconds, as a share of the most within the surrounding hour.
func (a *nvrAPI) motionActivity(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	from, to := queryTime(r, "after", now.Add(-time.Hour)), queryTime(r, "before", now)
	scale := int64(30)
	if v, err := strconv.Atoi(r.URL.Query().Get("scale")); err == nil && v > 0 && v <= 86400 {
		scale = int64(v)
	}
	type bin struct {
		StartTime int64   `json:"start_time"`
		Motion    float64 `json:"motion"`
		Camera    string  `json:"camera"`
	}
	cams := a.conf().Cameras
	if q := r.URL.Query().Get("cameras"); q != "" && q != "all" {
		cams = strings.Split(q, ",")
	}
	most := map[int64]*bin{}
	first, last := int64(math.MaxInt64), int64(0)
	for _, cam := range cams {
		if !a.conf().Known(cam) {
			continue
		}
		for _, rec := range a.s.n.Archive().Range(cam, from, to) {
			// A recording that only crosses the edge still draws inside it.
			if rec.Motion == 0 || rec.End.Before(from) || rec.Start.After(to) {
				continue
			}
			start := rec.Start
			if start.Before(from) {
				start = from
			}
			t := start.Unix() / scale * scale
			first, last = min(first, t), max(last, t)
			b := most[t]
			if b == nil {
				b = &bin{StartTime: t}
				most[t] = b
			}
			b.Motion = max(b.Motion, float64(rec.Motion))
			if !slices.Contains(strings.Split(b.Camera, ","), cam) {
				b.Camera = strings.TrimPrefix(b.Camera+","+cam, ",")
			}
		}
	}
	out := []bin{}
	if len(most) == 0 || (last-first)/scale > 100_000 {
		writeJSON(w, out)
		return
	}
	for t := first; t <= last; t += scale {
		if b := most[t]; b != nil {
			out = append(out, *b)
		} else {
			out = append(out, bin{StartTime: t})
		}
	}
	for part := range slices.Chunk(out, max(int(3600/scale), 1)) {
		lo, hi := part[0].Motion, part[0].Motion
		for _, b := range part {
			lo, hi = min(lo, b.Motion), max(hi, b.Motion)
		}
		for i := range part {
			if hi > lo {
				part[i].Motion = (part[i].Motion - lo) / (hi - lo) * 100
			} else {
				part[i].Motion = 0
			}
		}
	}
	writeJSON(w, out)
}

// piece is one recording's part in a playlist.
type piece struct {
	start         time.Time
	total         time.Duration // of the whole recording
	in, out, base time.Duration
}

// pieces cuts a camera's recordings to [from, to]. Times without recordings
// are skipped, as the UI expects.
func (a *nvrAPI) pieces(cam string, from, to time.Time) []piece {
	var out []piece
	var base time.Duration
	for _, rec := range a.s.n.Archive().Range(cam, from, to) {
		p := piece{start: rec.Start, total: rec.End.Sub(rec.Start), base: base}
		p.in, p.out = max(from.Sub(rec.Start), 0), min(to.Sub(rec.Start), p.total)
		if p.out-p.in < 50*time.Millisecond {
			continue
		}
		base += p.out - p.in
		out = append(out, p)
	}
	return out
}

func span(s string) (from, to time.Time, ok bool) {
	parts := strings.Split(s, "/") // start/{t}/end/{t}
	if len(parts) != 4 || parts[0] != "start" || parts[2] != "end" {
		return
	}
	from, ok1 := parseTime(parts[1])
	to, ok2 := parseTime(parts[3])
	return from, to, ok1 && ok2 && to.After(from) && to.Sub(from) <= maxSpan
}

// vod plays recordings as HLS with fragmented MP4, which also carries H.265.
func (a *nvrAPI) vod(w http.ResponseWriter, r *http.Request) {
	cam, rest := r.PathValue("camera"), r.PathValue("rest")
	if !a.conf().Known(cam) {
		fail(w, http.StatusNotFound, "No such camera.")
		return
	}
	if name, ok := strings.CutPrefix(rest, "media/"); ok {
		a.media(w, r, cam, name)
		return
	}
	i := strings.LastIndex(rest, "/")
	if i < 0 || !strings.HasSuffix(rest, ".m3u8") {
		http.NotFound(w, r)
		return
	}
	from, to, ok := span(rest[:i])
	if !ok {
		fail(w, http.StatusBadRequest, "Invalid time range.")
		return
	}
	ps := a.pieces(cam, from, to)
	if len(ps) == 0 {
		fail(w, http.StatusNotFound, "No recordings found.")
		return
	}
	longest := time.Duration(0)
	for _, p := range ps {
		longest = max(longest, p.out-p.in)
	}
	var b bytes.Buffer
	fmt.Fprintf(&b, "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:%d\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n", int(math.Ceil(longest.Seconds())))
	fmt.Fprintf(&b, "#EXT-X-MAP:URI=\"/vod/%s/media/%d.mp4\"\n", cam, ps[0].start.UnixMilli())
	for _, p := range ps {
		fmt.Fprintf(&b, "#EXTINF:%.3f,\n/vod/%s/media/%d_%d_%d_%d_%d.m4s\n", (p.out - p.in).Seconds(), cam,
			p.start.UnixMilli(), p.total.Milliseconds(), p.in.Milliseconds(), p.out.Milliseconds(), p.base.Milliseconds())
	}
	b.WriteString("#EXT-X-ENDLIST\n")
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(b.Bytes())
}

// media serves {start}.mp4, the header, and the segments a playlist lists.
func (a *nvrAPI) media(w http.ResponseWriter, r *http.Request, cam, name string) {
	stem, isInit := strings.CutSuffix(name, ".mp4")
	if !isInit {
		stem = strings.TrimSuffix(name, ".m4s")
	}
	var n []time.Duration
	for _, f := range strings.Split(stem, "_") {
		v, err := strconv.ParseInt(f, 10, 64)
		if err != nil || v < 0 || v > 1e14 || len(n) > 0 && v > maxSpan.Milliseconds() {
			http.NotFound(w, r)
			return
		}
		n = append(n, time.Duration(v)) // milliseconds until scaled below
	}
	if len(n) != 1 && len(n) != 5 || isInit != (len(n) == 1) {
		http.NotFound(w, r)
		return
	}
	clip, err := a.load(r.Context(), cam, time.UnixMilli(int64(n[0])))
	if err != nil {
		a.mediaError(w, r, cam, err)
		return
	}
	b := clip.Init
	kind := "video/mp4"
	if !isInit {
		kind = "video/iso.segment"
		if n[1] == 0 || n[2] >= n[3] {
			http.NotFound(w, r)
			return
		}
		if b, err = clip.Part(n[1]*time.Millisecond, n[2]*time.Millisecond, n[3]*time.Millisecond, n[4]*time.Millisecond); err != nil {
			a.mediaError(w, r, cam, err)
			return
		}
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.Write(b)
}

func (a *nvrAPI) load(ctx context.Context, cam string, start time.Time) (*live.Clip, error) {
	ts, err := a.s.n.Archive().Read(ctx, cam, start)
	if err != nil {
		return nil, err
	}
	return live.ParseClip(ts)
}

func (a *nvrAPI) mediaError(w http.ResponseWriter, r *http.Request, cam string, err error) {
	if r.Context().Err() != nil {
		return // the viewer moved on
	}
	if errors.Is(err, archive.ErrGone) {
		fail(w, http.StatusNotFound, "No recordings found.")
		return
	}
	a.log.Warn("cannot play a recording", "camera", cam, "err", err)
	fail(w, http.StatusBadGateway, "The recording could not be read from storage.")
}

// clip downloads a time range as one MP4.
func (a *nvrAPI) clip(w http.ResponseWriter, r *http.Request, cam, rest string) {
	from, to, ok := span(rest)
	if !ok {
		fail(w, http.StatusBadRequest, "Invalid time range.")
		return
	}
	a.writeClip(w, r, cam, from, to, true)
}

// writeClip sends the recordings between from and to as one MP4, as an
// attachment or inline.
func (a *nvrAPI) writeClip(w http.ResponseWriter, r *http.Request, cam string, from, to time.Time, attachment bool) {
	ps := a.pieces(cam, from, to)
	if len(ps) == 0 {
		fail(w, http.StatusNotFound, "No recordings found.")
		return
	}
	for i, p := range ps {
		clip, err := a.load(r.Context(), cam, p.start)
		var part []byte
		if err == nil {
			part, err = clip.Part(p.total, p.in, p.out, p.base)
		}
		if err != nil {
			if i == 0 {
				a.mediaError(w, r, cam, err)
				return
			}
			a.log.Warn("download ended early", "camera", cam, "err", err)
			panic(http.ErrAbortHandler) // so the browser reports a failed download
		}
		if i == 0 {
			w.Header().Set("Content-Type", "video/mp4")
			if attachment {
				w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s-%s.mp4"`, cam, from.UTC().Format("20060102T150405Z")))
			}
			w.Write(clip.Init)
		}
		if _, err := w.Write(part); err != nil {
			return
		}
	}
}

func (a *nvrAPI) recordingStill(w http.ResponseWriter, r *http.Request, cam, at string) {
	t, ok := parseTime(at)
	if !ok {
		fail(w, http.StatusBadRequest, "Invalid time.")
		return
	}
	recs := a.s.n.Archive().Range(cam, t, t)
	if len(recs) == 0 {
		fail(w, http.StatusNotFound, "Recording not found.")
		return
	}
	if a.ffmpeg == "" {
		fail(w, http.StatusNotImplemented, "this node has no ffmpeg to make stills")
		return
	}
	ts, err := a.s.n.Archive().Read(r.Context(), cam, recs[0].Start)
	if err != nil {
		a.mediaError(w, r, cam, err)
		return
	}
	release, ok := a.s.snaps.acquire(r.Context())
	if !ok {
		return
	}
	defer release()
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, a.ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "mpegts", "-i", "pipe:0",
		"-ss", fmt.Sprintf("%.3f", max(t.Sub(recs[0].Start).Seconds()-0.2, 0)), "-an", "-frames:v", "1",
		"-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1")
	var out bytes.Buffer
	cmd.Stdin, cmd.Stdout = bytes.NewReader(ts), &out
	cmd.Run() // closes its input early, which is not a failure
	if out.Len() == 0 {
		fail(w, http.StatusNotFound, "No frame could be decoded.")
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Write(out.Bytes())
}
