package e2e

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"aerie/internal/api"
	"aerie/internal/config"
	"aerie/internal/devlab"
	"aerie/internal/node"
	"aerie/internal/nvr"
)

// TestPlayback records to S3, restarts with an empty memory, and plays the
// recordings back from storage alone, for H.264 and H.265.
func TestPlayback(t *testing.T) { playback(t, "") }

// The same with several segments joined into each file.
func TestPlaybackJoinedFiles(t *testing.T) {
	playback(t, "min_file_size: 600KiB, max_file_wait: 30s, ")
}

func playback(t *testing.T, files string) {
	if testing.Short() {
		t.Skip("end-to-end test")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	ctx, cancel := context.WithCancel(context.Background())
	rtsp, err := devlab.StartRTSP("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer rtsp.Close()
	s3, err := devlab.StartS3("127.0.0.1:0", "cams")
	if err != nil {
		t.Fatal(err)
	}
	defer s3.Close()
	cams := map[string]string{"avc": "libx264", "hevc": "libx265"}
	var pubs []*exec.Cmd
	defer func() {
		cancel()
		for _, p := range pubs {
			p.Wait()
		}
	}()
	cameras := "cameras:\n"
	pool := ""
	for c, codec := range cams {
		p := devlab.TestCamera(ctx, rtsp.URL(c), codec)
		if err := p.Start(); err != nil {
			t.Fatal(err)
		}
		pubs = append(pubs, p)
		cameras += fmt.Sprintf("  %s: {ffmpeg: {inputs: [{path: %q, roles: [record]}]}}\n", c, rtsp.URL(c))
		pool += fmt.Sprintf("    %s: {url: %q, segment: {duration: 2s}, buffer: {hot_window: 1s}, motion: {enabled: %t, width: 320, height: 180}}\n", c, rtsp.URL(c), c == "avc")
	}
	waitFor(t, 15*time.Second, "test cameras", func() bool { return rtsp.Ready("avc") && rtsp.Ready("hevc") })
	fc, err := nvr.Parse([]byte(cameras))
	if err != nil {
		t.Fatal(err)
	}
	port := freePort(t, "tcp")
	start := func(cameras string) (*node.Node, func()) {
		cfg, err := config.Parse([]byte(fmt.Sprintf(`node: {id: n}
memory: {min: 32MiB, max: 128MiB}
api: {listen: "127.0.0.1:%d"}
pool:
  storage: {%stype: s3, prefix: p, s3: {endpoint: %q, bucket: cams, access_key: k, secret_key: s, path_style: true}}
%s`, port, files, s3.URL, cameras)))
		if err != nil {
			t.Fatal(err)
		}
		n, err := node.New(cfg, logger())
		if err != nil {
			t.Fatal(err)
		}
		nctx, stop := context.WithCancel(ctx)
		srv := api.New(n)
		srv.EnableNVR(fc, "", logger())
		served, ran := make(chan struct{}), make(chan struct{})
		go func() { defer close(served); srv.ListenAndServe(nctx, cfg.API.Listen) }()
		go func() { defer close(ran); n.Run(nctx) }()
		return n, func() { stop(); <-ran; <-served }
	}
	n, stop := start("  cameras:\n" + pool)
	waitFor(t, 100*time.Second, "uploads", func() bool {
		st := n.Status().Archive
		return st.Cameras["avc"].Recordings >= 8 && st.Cameras["hevc"].Recordings >= 8
	})
	stop()

	n, stop = start("") // no cameras, so nothing is in memory
	defer stop()
	waitFor(t, 10*time.Second, "the index to be rebuilt", func() bool { return n.Status().Archive.Ready })

	get := func(path string) (int, []byte) {
		r, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d%s", port, path))
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		b, _ := io.ReadAll(r.Body)
		return r.StatusCode, b
	}
	for cam := range cams {
		var recs []struct {
			Start    float64 `json:"start_time"`
			End      float64 `json:"end_time"`
			Duration float64 `json:"duration"`
			Motion   int     `json:"motion"`
		}
		_, b := get("/api/" + cam + "/recordings")
		if err := json.Unmarshal(b, &recs); err != nil || len(recs) < 8 {
			t.Fatalf("%s recordings: %s", cam, b)
		}
		// The test picture moves all the time. Only one camera is analysed, and
		// it reports nothing until the detector has settled.
		for _, r := range recs[5:7] {
			if (r.Motion > 0) != (cam == "avc") {
				t.Fatalf("%s motion: %s", cam, b)
			}
		}
		// Begin inside the first recording and end inside the last.
		from, to := recs[0].Start+0.9, recs[3].Start+1.1
		want := to - from
		path := fmt.Sprintf("%s/start/%.3f/end/%.3f", cam, from, to)
		code, playlist := get("/vod/" + path + "/master.m3u8")
		if code != 200 || strings.Count(string(playlist), "#EXT-X-MAP") != 4 {
			t.Fatalf("%s playlist: %d %s", cam, code, playlist)
		}
		code, mp4 := get("/api/" + path + "/clip.mp4")
		if code != 200 {
			t.Fatalf("%s clip: %d", cam, code)
		}
		file := filepath.Join(t.TempDir(), "clip.mp4")
		os.WriteFile(file, mp4, 0o644)
		for what, src := range map[string]string{"clip": file, "playlist": fmt.Sprintf("http://127.0.0.1:%d/vod/%s/index.m3u8", port, path)} {
			// Presentation times must run on without a jump anywhere.
			out, err := exec.Command("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=dts_time", "-of", "csv=p=0", src).CombinedOutput()
			if err != nil {
				t.Fatalf("%s %s: %v %s", cam, what, err, out)
			}
			var times []float64
			for _, l := range strings.Fields(string(out)) {
				if v, err := strconv.ParseFloat(strings.Trim(l, ","), 64); err == nil {
					times = append(times, v)
				}
			}
			if len(times) < 50 {
				t.Fatalf("%s %s: %d packets", cam, what, len(times))
			}
			for i := 1; i < len(times); i++ {
				if d := times[i] - times[i-1]; d < 0 || d > 0.2 {
					t.Fatalf("%s %s: jump of %.3fs at %.3fs", cam, what, d, times[i])
				}
			}
			if got := times[len(times)-1] - times[0]; got < want-0.15 || got > want+0.05 {
				t.Fatalf("%s %s lasts %.2fs, want %.2fs", cam, what, got, want)
			}
			if b, err := exec.Command("ffmpeg", "-v", "error", "-i", src,
				"-fps_mode", "passthrough", "-enc_time_base", "1:90000", "-f", "null", "-").CombinedOutput(); err != nil || len(b) > 0 {
				t.Fatalf("%s %s does not decode cleanly: %v %s", cam, what, err, b)
			}
		}
		if code, b := get(fmt.Sprintf("/api/%s/recordings/%.3f/snapshot.jpg", cam, from)); code != 200 || len(b) < 1000 {
			t.Fatalf("%s still: %d", cam, code)
		}
		var days []struct {
			Hours []struct{ Duration int }
		}
		if _, b := get("/api/" + cam + "/recordings/summary?timezone=Asia/Kolkata"); json.Unmarshal(b, &days) != nil || len(days) == 0 || days[0].Hours[0].Duration == 0 {
			t.Fatalf("%s summary: %s", cam, b)
		}
	}
	if _, b := get("/api/review/activity/motion?scale=2"); !strings.Contains(string(b), `"camera": "avc"`) || strings.Contains(string(b), "hevc") {
		t.Errorf("activity: %s", b)
	}
	for _, p := range []string{"/vod/nope/start/1/end/2/index.m3u8", "/vod/avc/start/1/end/2/index.m3u8", "/vod/avc/media/1.mp4", "/vod/avc/media/1_2_3.m4s"} {
		if code, _ := get(p); code != 404 {
			t.Errorf("%s: %d", p, code)
		}
	}
}
