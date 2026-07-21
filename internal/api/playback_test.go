package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/node"
	"aerie/internal/track"
	"aerie/internal/upload"
)

// A long recording is cut into short fragments that still cover all of it.
func TestHLSSegments(t *testing.T) {
	base := time.Date(2026, 12, 20, 13, 0, 0, 0, time.UTC)
	ps := []piece{{start: base, total: 60 * time.Second, in: 0, out: 60 * time.Second}}
	segs, longest := fixedSegments(ps, segmentTarget)
	if len(segs) != 10 || longest != 6*time.Second {
		t.Fatalf("%d segments, longest %v", len(segs), longest)
	}
	for i, s := range segs {
		if s.start != base.UnixMilli() || s.total != 60000 || s.in != int64(i)*6000 || s.out != int64(i+1)*6000 || s.base != int64(i)*6000 {
			t.Fatalf("segment %d: %+v", i, s)
		}
	}

	// Two recordings with a gap: each is cut on its own, and the timeline
	// position carries on across the gap.
	segs, _ = fixedSegments([]piece{
		{start: base, total: 12 * time.Second, in: 0, out: 12 * time.Second, base: 0},
		{start: base.Add(20 * time.Second), total: 5 * time.Second, in: 0, out: 5 * time.Second, base: 12 * time.Second},
	}, segmentTarget)
	if len(segs) != 3 || segs[2].base != 12_000 || segs[2].out-segs[2].in != 5000 {
		t.Fatalf("segments across a gap: %+v", segs)
	}

	// A range that starts inside a recording is cut from there.
	segs, _ = fixedSegments([]piece{{start: base, total: 20 * time.Second, in: 2 * time.Second, out: 7 * time.Second, base: -2 * time.Second}}, segmentTarget)
	if len(segs) != 1 || segs[0].in != 2000 || segs[0].out != 7000 || segs[0].base != -2000 {
		t.Fatalf("partial recording: %+v", segs)
	}

	// A span too long for the most segments gets longer ones.
	total := time.Duration(maxSegments) * 10 * time.Second
	segs, longest = fixedSegments([]piece{{start: base, total: total, in: 0, out: total}}, hlsTarget(total))
	if len(segs) != maxSegments || longest != 10*time.Second {
		t.Fatalf("%d segments, longest %v", len(segs), longest)
	}
}

func testCache(limit int64, size func(string) int64) *clipCache[string] {
	return newClipCache(limit, size)
}

// The cache drops the least recently used recording when it is full, and
// loads it again next time.
func TestClipCacheEvicts(t *testing.T) {
	c := testCache(15, func(s string) int64 { return int64(len(s)) })
	loads := map[string]int{}
	get := func(k string) string {
		v, err := c.get(context.Background(), clipKey{cam: k}, func(context.Context) (string, error) {
			loads[k]++
			return k + "-value", nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	get("a")
	time.Sleep(time.Millisecond) // so the order of use is clear
	get("b")
	time.Sleep(time.Millisecond)
	get("c") // 3 * 7 bytes: the oldest, a, goes
	if loads["a"] != 1 {
		t.Fatalf("loads %v", loads)
	}
	get("a")
	if loads["a"] != 2 {
		t.Fatalf("a was kept: %v", loads)
	}
	// A recording larger than the whole cache is handed out but not kept.
	big := "0123456789012345678901234567890"
	if v, _ := c.get(context.Background(), clipKey{cam: "big"}, func(context.Context) (string, error) { return big, nil }); v != big {
		t.Fatal(v)
	}
	if c.bytes > 15 {
		t.Fatalf("an oversized recording was kept: %d bytes", c.bytes)
	}
}

// Requests for the same recording share one load.
func TestClipCacheSharesLoad(t *testing.T) {
	c := testCache(1<<20, func(s string) int64 { return int64(len(s)) })
	var mu sync.Mutex
	loads := 0
	load := func(context.Context) (string, error) {
		mu.Lock()
		loads++
		mu.Unlock()
		time.Sleep(30 * time.Millisecond)
		return "video", nil
	}
	var wg sync.WaitGroup
	for range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if v, err := c.get(context.Background(), clipKey{cam: "a"}, load); err != nil || v != "video" {
				t.Errorf("%q %v", v, err)
			}
		}()
	}
	wg.Wait()
	if loads != 1 {
		t.Fatalf("%d loads", loads)
	}
}

// When the request that was loading a recording goes away, the others try
// again with their own context instead of inheriting its failure.
func TestClipCacheRetriesAfterAbortedLoad(t *testing.T) {
	c := testCache(1<<20, func(s string) int64 { return int64(len(s)) })
	key := clipKey{cam: "a"}
	started, release := make(chan struct{}), make(chan struct{})
	var mu sync.Mutex
	calls := 0
	ctx1, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		c.get(ctx1, key, func(ctx context.Context) (string, error) {
			mu.Lock()
			calls++
			n := calls
			mu.Unlock()
			if n == 1 {
				close(started)
				<-release
				cancel() // the viewer moved on
				return "", ctx.Err()
			}
			return "ok", nil
		})
	}()
	<-started
	// A second viewer asks for the same recording while it is loading. It
	// either waits for it or starts its own load, so let the first finish.
	type result struct {
		v   string
		err error
	}
	second := make(chan result, 1)
	go func() {
		v, err := c.get(context.Background(), key, func(context.Context) (string, error) {
			mu.Lock()
			calls++
			mu.Unlock()
			return "ok", nil
		})
		second <- result{v, err}
	}()
	close(release)
	<-done
	if got := <-second; got.err != nil || got.v != "ok" {
		t.Fatalf("%q %v", got.v, got.err)
	}
	if mu.Lock(); calls != 2 {
		t.Fatalf("%d calls", calls)
	}
	mu.Unlock()

	// A real error is shared, not retried.
	calls = 0
	boom := errors.New("storage failed")
	for range 2 {
		if _, err := c.get(context.Background(), clipKey{cam: "b"}, func(context.Context) (string, error) {
			calls++
			return "", boom
		}); !errors.Is(err, boom) {
			t.Fatalf("err %v", err)
		}
	}
	if calls != 2 {
		t.Fatalf("%d calls", calls) // one per request: failures are not cached
	}
}

// Fragments start at keyframes, so a decoder can start on each and the
// playlist has no gap or overlap.
func TestAlignPiece(t *testing.T) {
	p := piece{start: time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC), total: 20 * time.Second, in: 0, out: 20 * time.Second, base: 0}
	kfs := []time.Duration{1 * time.Second, 2500 * time.Millisecond, 4 * time.Second, 7 * time.Second, 9 * time.Second, 13 * time.Second, 18 * time.Second}
	segs := alignPiece(p, kfs, 6*time.Second)
	want := [][2]int64{{0, 4000}, {4000, 9000}, {9000, 13000}, {13000, 18000}, {18000, 20000}}
	if len(segs) != len(want) {
		t.Fatalf("%d segments: %+v", len(segs), segs)
	}
	for i, w := range want {
		if segs[i].in != w[0] || segs[i].out != w[1] {
			t.Fatalf("segment %d: %+v, want %v", i, segs[i], w)
		}
		if i > 0 && segs[i].base != segs[i-1].base+segs[i-1].out-segs[i-1].in {
			t.Fatalf("timeline jumps at %d: %+v", i, segs)
		}
	}
	// A keyframe far away is better than a fragment that starts mid picture.
	segs = alignPiece(piece{in: 0, out: 20 * time.Second}, []time.Duration{30 * time.Second}, 6*time.Second)
	if len(segs) != 1 || segs[0].in != 0 || segs[0].out != 20000 {
		t.Fatalf("sparse keyframes: %+v", segs)
	}
	// A range that starts inside the recording keeps its base.
	segs = alignPiece(piece{in: 2 * time.Second, out: 8 * time.Second, base: 10 * time.Second}, []time.Duration{3 * time.Second, 6 * time.Second}, 6*time.Second)
	if len(segs) != 2 || segs[0].base != 10000 || segs[1].base != 14000 {
		t.Fatalf("offset range: %+v", segs)
	}
}

// Each recording in a playlist gets its own init segment after a
// discontinuity, and a token goes in every URI.
func TestPlaylistText(t *testing.T) {
	segs := []hlsSegment{
		{start: 1000, total: 20000, in: 0, out: 6000, base: 0},
		{start: 1000, total: 20000, in: 6000, out: 12000, base: 6000},
		{start: 21000, total: 10000, in: 0, out: 4000, base: 12000},
	}
	pl := string(playlistText("yard", segs, 6*time.Second, "?token=abc", "avc1.640028"))
	for _, want := range []string{
		"#EXT-X-TARGETDURATION:6",
		"#EXT-X-AERIE-CODEC:avc1.640028",
		"#EXT-X-MAP:URI=\"/vod/yard/media/1000.mp4?token=abc\"",
		"#EXT-X-MAP:URI=\"/vod/yard/media/21000.mp4?token=abc\"",
		"#EXT-X-DISCONTINUITY\n#EXT-X-MAP:URI=\"/vod/yard/media/21000.mp4",
		"/vod/yard/media/1000_20000_6000_12000_6000.m4s?token=abc",
		"#EXT-X-ENDLIST",
	} {
		if !strings.Contains(pl, want) {
			t.Errorf("missing %q in\n%s", want, pl)
		}
	}
	if n := strings.Count(pl, "#EXT-X-MAP"); n != 2 {
		t.Errorf("%d init segments", n)
	}
	if n := strings.Count(pl, "#EXT-X-DISCONTINUITY"); n != 1 {
		t.Errorf("%d discontinuities", n)
	}
}

// The hour summary counts events for the requested camera only, in the hour
// they happened, and ignores events outside its recorded hours.
func TestRecordingHoursCountsCameraEvents(t *testing.T) {
	cfg, err := config.Parse([]byte("node: {id: n}"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	base := time.Now().UTC().Truncate(time.Hour).Add(-3 * time.Hour)
	for _, cam := range []string{"cpplus_55", "cpplus_68"} {
		n.Archive().Add(upload.Object{Camera: cam, Start: base, End: base.Add(10 * time.Minute), Size: 1 << 20, Ref: cam + "-rec"})
	}
	for i := range 3 {
		n.Events().Start("cpplus_55", track.Track{ID: fmt.Sprintf("a%d", i), Label: "motion", Start: base.Add(time.Duration(i) * time.Minute)})
	}
	n.Events().Start("cpplus_68", track.Track{ID: "b0", Label: "motion", Start: base.Add(5 * time.Minute)})
	// Outside the recorded hours, so it is not counted anywhere.
	n.Events().Start("cpplus_55", track.Track{ID: "late", Label: "motion", Start: base.Add(3 * time.Hour)})

	a := &nvrAPI{s: New(n), log: slog.New(slog.DiscardHandler)}
	type hour struct {
		Hour   string `json:"hour"`
		Events int    `json:"events"`
	}
	type day struct {
		Day    string `json:"day"`
		Events int    `json:"events"`
		Hours  []hour `json:"hours"`
	}
	summary := func(cam string) []day {
		r := httptest.NewRequest("GET", "/api/"+cam+"/recordings/summary?timezone=UTC", nil)
		w := httptest.NewRecorder()
		a.recordingHours(w, r, cam)
		if w.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", cam, w.Code, w.Body.String())
		}
		var out []day
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}

	front := summary("cpplus_55")
	if len(front) != 1 || front[0].Day != base.Format("2006-01-02") || front[0].Events != 3 {
		t.Fatalf("cpplus_55: %+v", front)
	}
	if len(front[0].Hours) != 1 || front[0].Hours[0].Hour != base.Format("15") || front[0].Hours[0].Events != 3 {
		t.Fatalf("cpplus_55 hours: %+v", front[0].Hours)
	}
	back := summary("cpplus_68")
	if len(back) != 1 || back[0].Events != 1 || len(back[0].Hours) != 1 || back[0].Hours[0].Events != 1 {
		t.Fatalf("cpplus_68: %+v", back)
	}
}
