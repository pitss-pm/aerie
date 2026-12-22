package api

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata" // the UI asks for summaries in the viewer's time zone

	"aerie/internal/archive"
	"aerie/internal/event"
	"aerie/internal/live"
)

const (
	// maxSpan bounds how much one playlist or download may cover.
	maxSpan = 25 * time.Hour
	// segmentTarget is the length a playback segment aims for, so a player
	// starts after a small fragment rather than a whole recording.
	segmentTarget = 6 * time.Second
	// maxSegments keeps a playlist covering maxSpan a sane size; longer
	// spans get longer segments.
	maxSegments = 4000
	// clipCacheLimit bounds the parsed recordings kept in memory.
	clipCacheLimit = 256 << 20
)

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

// recordingDays tells which days have recordings, for the calendar. Camera
// groups expand to their cameras; an unknown group matches none, and when both
// cameras and groups are given only cameras in both are kept.
func (a *nvrAPI) recordingDays(w http.ResponseWriter, r *http.Request) {
	zone := queryZone(r)
	q := r.URL.Query()
	explicit := q.Get("cameras") != "" && q.Get("cameras") != "all"
	cams := a.conf().Cameras
	if explicit {
		cams = strings.Split(q.Get("cameras"), ",")
	}
	if names := append(splitList(q.Get("groups")), splitList(q.Get("group"))...); len(names) > 0 {
		groups := a.conf().CameraGroups()
		var resolved []string
		for _, name := range names {
			resolved = append(resolved, groups[name]...)
		}
		if len(resolved) == 0 {
			cams = nil
		} else if explicit {
			inGroup := map[string]bool{}
			for _, cam := range resolved {
				inGroup[cam] = true
			}
			var both []string
			for _, cam := range cams {
				if inGroup[cam] {
					both = append(both, cam)
				}
			}
			cams = both
		} else {
			cams = resolved
		}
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
	// Events are what the UI marks on the timeline, per hour and day. Only the
	// requested camera's events count, as the summary is per camera.
	for _, e := range a.s.n.Events().List(event.Filter{Cameras: []string{cam}}) {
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
	slices.Reverse(days) // newest first, as the UI has it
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
	size          int64
}

// pieces cuts a camera's recordings to [from, to]. Times without recordings
// are skipped, as the UI expects.
func (a *nvrAPI) pieces(cam string, from, to time.Time) []piece {
	return piecesOf(a.s.n.Archive().Range(cam, from, to), from, to)
}

func piecesOf(recs []archive.Recording, from, to time.Time) []piece {
	var out []piece
	var base time.Duration
	for _, rec := range recs {
		p := piece{start: rec.Start, total: rec.End.Sub(rec.Start), base: base, size: rec.Size}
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

// hlsSegment is one fragment of a recording in a playlist. Times are
// milliseconds into the recording (in, out), of it (total) and into the
// camera's timeline (base), so the clip can be cut without the playlist.
type hlsSegment struct {
	start, total, in, out, base int64
}

// hlsSegments cuts the pieces into fragments of about segmentTarget, each
// starting at a keyframe: a player can only start decoding at one, and
// fragments that all start at keyframes join without gaps or overlaps. It
// also returns the longest one, for EXT-X-TARGETDURATION.
func (a *nvrAPI) hlsSegments(ctx context.Context, cam string, ps []piece) (segs []hlsSegment, longest time.Duration, codec string) {
	var total time.Duration
	for _, p := range ps {
		total += p.out - p.in
	}
	target := hlsTarget(total)
	for _, p := range ps {
		var kfs []time.Duration
		if clip, err := a.load(ctx, cam, p.start, p.size); err == nil {
			kfs = clip.Keyframes(p.total)
			if codec == "" {
				codec = clip.Codec
			}
		}
		var part []hlsSegment
		if len(kfs) > 0 {
			part = alignPiece(p, kfs, target)
		} else {
			part, _ = fixedSegments([]piece{p}, target) // unreadable: cut on time
		}
		segs = append(segs, part...)
		for _, s := range part {
			longest = max(longest, time.Duration(s.out-s.in)*time.Millisecond)
		}
	}
	return segs, longest, codec
}

// hlsTarget is the fragment length: segmentTarget, longer when the span would
// need more than maxSegments fragments.
func hlsTarget(total time.Duration) time.Duration {
	if d := (total + maxSegments - 1) / maxSegments; d > segmentTarget {
		return d
	}
	return segmentTarget
}

// alignPiece cuts one piece at the keyframes in it, near each target length.
// A fragment longer than the target is better than one that starts where a
// decoder cannot: without a keyframe nearby the fragment simply lasts longer.
func alignPiece(p piece, kfs []time.Duration, target time.Duration) []hlsSegment {
	inMs, outMs := p.in.Milliseconds(), p.out.Milliseconds()
	cuts := []int64{inMs}
	for cur := inMs; cur < outMs; {
		want := min(cur+target.Milliseconds(), outMs)
		next := outMs
		for _, k := range kfs {
			km := k.Milliseconds()
			if km > cur && km <= want {
				next = km
			} else if km > want {
				break
			}
		}
		if next == outMs && want < outMs {
			for _, k := range kfs {
				if km := k.Milliseconds(); km > want && km < outMs {
					next = km
					break
				}
			}
		}
		if next <= cur {
			break
		}
		cuts = append(cuts, next)
		cur = next
	}
	var out []hlsSegment
	for i := 0; i+1 < len(cuts); i++ {
		out = append(out, hlsSegment{p.start.UnixMilli(), p.total.Milliseconds(), cuts[i], cuts[i+1],
			p.base.Milliseconds() + cuts[i] - inMs})
	}
	return out
}

// fixedSegments cuts pieces into segments of about segmentTarget, longer when
// the whole span would otherwise need more than maxSegments of them. It is
// used when a recording cannot be read to find its keyframes.
func fixedSegments(ps []piece, target time.Duration) (segs []hlsSegment, longest time.Duration) {
	segMs := max(target.Milliseconds(), int64(1))
	for _, p := range ps {
		inMs, outMs := p.in.Milliseconds(), p.out.Milliseconds()
		for off := inMs; off < outMs; off += segMs {
			end := min(off+segMs, outMs)
			s := hlsSegment{p.start.UnixMilli(), p.total.Milliseconds(), off, end,
				p.base.Milliseconds() + off - inMs}
			segs = append(segs, s)
			longest = max(longest, time.Duration(s.out-s.in)*time.Millisecond)
		}
	}
	return segs, longest
}

// vod plays recordings as HLS with fragmented MP4, which also carries H.265.
// Recordings are cut into short segments so a player starts after one small
// fragment and can seek anywhere without downloading a whole recording.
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
	segs, longest, codec := a.hlsSegments(r.Context(), cam, ps)
	// A player that signed in with ?token= cannot send it on the fragments,
	// so it goes in every URI.
	auth := ""
	if tok := r.URL.Query().Get("token"); tok != "" {
		auth = "?token=" + url.QueryEscape(tok)
	}
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(playlistText(cam, segs, longest, auth, codec))
}

// playlistText writes an HLS playlist. Each recording gets its own init
// segment, after a discontinuity: two recordings can differ in codec
// parameters, and a decoder given the first one for both fails.
func playlistText(cam string, segs []hlsSegment, longest time.Duration, auth, codec string) []byte {
	var b bytes.Buffer
	fmt.Fprintf(&b, "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:%d\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n", int(math.Ceil(longest.Seconds())))
	if codec != "" {
		// Not standard HLS, but a browser needs it to set up its decoder
		// before it can see the init segment. Players ignore what they do not know.
		fmt.Fprintf(&b, "#EXT-X-AERIE-CODEC:%s\n", codec)
	}
	last := int64(-1)
	for _, s := range segs {
		if s.start != last {
			if last >= 0 {
				b.WriteString("#EXT-X-DISCONTINUITY\n")
			}
			fmt.Fprintf(&b, "#EXT-X-MAP:URI=\"/vod/%s/media/%d.mp4%s\"\n", cam, s.start, auth)
			last = s.start
		}
		fmt.Fprintf(&b, "#EXTINF:%.3f,\n/vod/%s/media/%d_%d_%d_%d_%d.m4s%s\n", float64(s.out-s.in)/1000, cam,
			s.start, s.total, s.in, s.out, s.base, auth)
	}
	b.WriteString("#EXT-X-ENDLIST\n")
	return b.Bytes()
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
	if !isInit && (n[1] == 0 || n[2] >= n[3]) {
		http.NotFound(w, r)
		return
	}
	start := time.UnixMilli(int64(n[0]))
	rec, found := a.recording(cam, start)
	if !found {
		a.mediaError(w, r, cam, archive.ErrGone)
		return
	}
	clip, err := a.load(r.Context(), cam, start, rec.Size)
	if err != nil {
		a.mediaError(w, r, cam, err)
		return
	}
	b := clip.Init
	kind := "video/mp4"
	if !isInit {
		kind = "video/iso.segment"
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

// recording finds the recording that starts at start.
func (a *nvrAPI) recording(cam string, start time.Time) (archive.Recording, bool) {
	ms := start.UnixMilli()
	for _, rec := range a.s.n.Archive().Range(cam, start, start) {
		if rec.Start.UnixMilli() == ms {
			return rec, true
		}
	}
	return archive.Recording{}, false
}

// clipKey identifies a parsed recording. Its size and the storage generation
// keep a recording that was replaced or came from another storage separate.
type clipKey struct {
	cam   string
	start int64
	size  int64
	gen   int
}

// clipCache keeps parsed recordings in memory for the segments cut from them.
// Requests for the same key share one load, and the cache never holds more
// than limit bytes.
type clipCache[T any] struct {
	mu      sync.Mutex
	entries map[clipKey]*clipEntry[T]
	bytes   int64
	limit   int64
	size    func(T) int64
}

type clipEntry[T any] struct {
	ready   chan struct{}
	val     T
	bytes   int64
	held    bool // counted in the cache's bytes
	err     error
	aborted bool // the loader's context ended before it finished
	used    time.Time
}

func newClipCache[T any](limit int64, size func(T) int64) *clipCache[T] {
	return &clipCache[T]{entries: map[clipKey]*clipEntry[T]{}, limit: limit, size: size}
}

// get returns the cached value for key, loading it at most once among the
// requests waiting on it. If the request that was loading it goes away, the
// others try again with their own context instead of inheriting its failure.
func (c *clipCache[T]) get(ctx context.Context, key clipKey, load func(context.Context) (T, error)) (T, error) {
	var zero T
	for {
		c.mu.Lock()
		e := c.entries[key]
		if e == nil {
			e = &clipEntry[T]{ready: make(chan struct{}), used: time.Now()}
			c.entries[key] = e
			c.mu.Unlock()
			return c.fill(ctx, key, e, load)
		}
		e.used = time.Now()
		c.mu.Unlock()
		select {
		case <-e.ready:
		case <-ctx.Done():
			return zero, ctx.Err()
		}
		if e.err == nil {
			return e.val, nil
		}
		if !e.aborted {
			return zero, e.err
		}
	}
}

func (c *clipCache[T]) fill(ctx context.Context, key clipKey, e *clipEntry[T], load func(context.Context) (T, error)) (T, error) {
	v, err := load(ctx)
	c.mu.Lock()
	if err != nil {
		e.err, e.aborted = err, ctx.Err() != nil
		if c.entries[key] == e {
			delete(c.entries, key)
		}
		close(e.ready)
		c.mu.Unlock()
		return v, err
	}
	e.val = v
	if n := c.size(v); n > 0 && n <= c.limit {
		e.held, e.bytes = true, n
		c.bytes += n
		c.evictLocked(key)
	} else if c.entries[key] == e {
		// Too large to keep; only the requests already waiting on it get it.
		delete(c.entries, key)
	}
	close(e.ready)
	c.mu.Unlock()
	return v, nil
}

// evictLocked drops least recently used entries until the cache fits, never
// dropping keep, the one that was just added.
func (c *clipCache[T]) evictLocked(keep clipKey) {
	for c.bytes > c.limit {
		var oldest clipKey
		var o *clipEntry[T]
		for k, e := range c.entries {
			if !e.held || k == keep {
				continue
			}
			if o == nil || e.used.Before(o.used) {
				oldest, o = k, e
			}
		}
		if o == nil {
			return
		}
		o.held = false
		c.bytes -= o.bytes
		delete(c.entries, oldest)
	}
}

func (a *nvrAPI) load(ctx context.Context, cam string, start time.Time, size int64) (*live.Clip, error) {
	key := clipKey{cam: cam, start: start.UnixMilli(), size: size, gen: a.s.n.Archive().Generation()}
	return a.clips.get(ctx, key, func(ctx context.Context) (*live.Clip, error) {
		ts, err := a.s.n.Archive().Read(ctx, cam, start)
		if err != nil {
			return nil, err
		}
		return live.ParseClip(ts)
	})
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
	ps := piecesOf(a.s.n.Archive().RangeNow(cam, from, to), from, to)
	if len(ps) == 0 {
		fail(w, http.StatusNotFound, "No recordings found.")
		return
	}
	for i, p := range ps {
		clip, err := a.load(r.Context(), cam, p.start, p.size)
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
