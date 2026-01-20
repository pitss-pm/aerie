// Package e2e runs whole nodes against a local RTSP server, synthetic
// cameras and an in-memory S3.
package e2e

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"aerie/internal/api"
	"aerie/internal/config"
	"aerie/internal/devlab"
	"aerie/internal/node"
)

const secret = "e2e-mesh-secret-0123456789"

func freePort(t *testing.T, network string) int {
	t.Helper()
	if network == "udp" {
		c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		return c.LocalAddr().(*net.UDPAddr).Port
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

type runningNode struct {
	id     string
	n      *node.Node
	cancel context.CancelFunc
	done   chan struct{}
}

func logger() *slog.Logger {
	if os.Getenv("AERIE_E2E_LOG") != "" {
		return slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	}
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func waitFor(t *testing.T, timeout time.Duration, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
	t.Fatalf("timed out after %s waiting for %s", timeout, what)
}

func TestMeshRecordsAndFailsOver(t *testing.T) {
	if testing.Short() {
		t.Skip("end-to-end test")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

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

	cams := []string{"cam0", "cam1", "cam2", "cam3"}
	var publishers []*exec.Cmd
	defer func() {
		cancel()
		for _, p := range publishers {
			p.Wait()
		}
	}()
	for i, c := range cams {
		codec := "libx264"
		if i == 3 {
			codec = "libx265"
		}
		cmd := devlab.TestCamera(ctx, rtsp.URL(c), codec)
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		publishers = append(publishers, cmd)
	}
	waitFor(t, 15*time.Second, "test cameras", func() bool {
		for _, c := range cams {
			if !rtsp.Ready(c) {
				return false
			}
		}
		return true
	})

	// Only node a starts with the camera pool; b and c must get it from the
	// mesh.
	var poolYAML strings.Builder
	fmt.Fprintf(&poolYAML, "  version: 1\n  storage:\n    type: s3\n    s3: {endpoint: %q, bucket: cams, access_key: k, secret_key: s, path_style: true}\n  cameras:\n", s3.URL)
	for _, c := range cams {
		fmt.Fprintf(&poolYAML, "    %s:\n      url: %s\n      segment: {duration: 2s}\n      buffer: {hot_window: 4s}\n", c, rtsp.URL(c))
	}

	ids := []string{"a", "b", "c"}
	udp := map[string]int{}
	tcp := map[string]int{}
	for _, id := range ids {
		udp[id], tcp[id] = freePort(t, "udp"), freePort(t, "tcp")
	}
	nodes := map[string]*runningNode{}
	for _, id := range ids {
		var peers []string
		for _, o := range ids {
			if o != id {
				peers = append(peers, fmt.Sprintf("127.0.0.1:%d", udp[o]))
			}
		}
		y := fmt.Sprintf(`node: {id: %s}
memory: {min: 32MiB, max: 256MiB}
api: {listen: "127.0.0.1:%d"}
mesh:
  enabled: true
  secret: %s
  bind: "127.0.0.1:%d"
  multicast: "off"
  peers: [%s]
  heartbeat_interval: 200ms
  failure_timeout: 1500ms
  join_grace: 600ms
  handoff_timeout: 5s
`, id, tcp[id], secret, udp[id], strings.Join(peers, ", "))
		if id == "a" {
			y += "pool:\n" + poolYAML.String()
		}
		cfg, err := config.Parse([]byte(y))
		if err != nil {
			t.Fatalf("config %s: %v", id, err)
		}
		n, err := node.New(cfg, logger().With("node", id))
		if err != nil {
			t.Fatal(err)
		}
		nctx, ncancel := context.WithCancel(ctx)
		rn := &runningNode{id: id, n: n, cancel: ncancel, done: make(chan struct{})}
		go api.New(n).ListenAndServe(nctx, cfg.API.Listen)
		go func() { defer close(rn.done); n.Run(nctx) }()
		nodes[id] = rn
	}
	defer func() {
		for _, rn := range nodes {
			rn.cancel()
			<-rn.done
		}
	}()

	owners := func(alive []string) map[string][]string {
		out := map[string][]string{}
		for _, id := range alive {
			for _, c := range nodes[id].n.Status().Cameras {
				if c.Here && c.Runtime != nil && c.Runtime.State == "streaming" {
					out[c.Name] = append(out[c.Name], id)
				}
			}
		}
		return out
	}
	settled := func(alive []string) bool {
		o := owners(alive)
		for _, c := range cams {
			if len(o[c]) != 1 {
				return false
			}
		}
		return true
	}

	waitFor(t, 15*time.Second, "pool to reach every node", func() bool {
		for _, rn := range nodes {
			if rn.n.Pool().Version != 1 || len(rn.n.Pool().Cameras) != 4 {
				return false
			}
		}
		return true
	})
	waitFor(t, 30*time.Second, "every camera streaming on exactly one node", func() bool { return settled(ids) })
	o := owners(ids)
	t.Logf("assignment: %v", o)
	perNode := map[string]int{}
	for _, c := range cams {
		perNode[o[c][0]]++
	}
	for id, k := range perNode {
		if k > 2 {
			t.Errorf("node %s holds %d of 4 cameras: not balanced", id, k)
		}
	}

	countFor := func(cam, node string) int {
		k := 0
		for _, obj := range s3.Objects() {
			if strings.HasPrefix(obj.Key, cam+"/") && (node == "" || strings.Contains(obj.Key, "_"+node+"_")) {
				k++
			}
		}
		return k
	}
	waitFor(t, 30*time.Second, "segments of every camera in S3", func() bool {
		for _, c := range cams {
			if countFor(c, "") < 2 {
				return false
			}
		}
		return true
	})

	// Every uploaded segment must play on its own from a keyframe. The first
	// may be short: a node records until the one that should is ready.
	for _, c := range []string{"cam0", "cam3"} {
		checked, longest := 0, 0
		for _, obj := range s3.Objects() {
			if !strings.HasPrefix(obj.Key, c+"/") {
				continue
			}
			data, err := s3.Get(obj.Key)
			if err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
				"frame=key_frame", "-of", "csv=p=0", "-i", "pipe:0")
			cmd.Stdin = bytes.NewReader(data)
			out, err := cmd.Output()
			frames := strings.Fields(string(out))
			if err != nil || len(frames) == 0 || !strings.HasPrefix(frames[0], "1") {
				t.Errorf("%s: %d frames, first keyframe=%v, err=%v", obj.Key, len(frames), len(frames) > 0 && strings.HasPrefix(frames[0], "1"), err)
			}
			longest = max(longest, len(frames))
			if checked++; checked == 3 {
				break
			}
		}
		if checked < 2 || longest < 10 {
			t.Errorf("%s: %d segments checked, the longest has %d frames", c, checked, longest)
		}
	}

	// Kill the busiest node.
	victim := ""
	for id, k := range perNode {
		if victim == "" || k > perNode[victim] || (k == perNode[victim] && id < victim) {
			victim = id
		}
	}
	var orphaned []string
	for _, c := range cams {
		if o[c][0] == victim {
			orphaned = append(orphaned, c)
		}
	}
	t.Logf("killing node %s, which streams %v", victim, orphaned)
	nodes[victim].cancel()
	<-nodes[victim].done
	killedAt := time.Now()
	delete(nodes, victim)
	var alive []string
	for _, id := range ids {
		if id != victim {
			alive = append(alive, id)
		}
	}
	waitFor(t, 20*time.Second, "survivors to take over", func() bool { return settled(alive) })
	t.Logf("takeover after %s: %v", time.Since(killedAt).Round(100*time.Millisecond), owners(alive))
	newOwners := owners(alive)
	waitFor(t, 20*time.Second, "survivors to upload the orphaned cameras", func() bool {
		for _, c := range orphaned {
			if countFor(c, newOwners[c][0]) < 1 {
				return false
			}
		}
		return true
	})

	// Memory is bounded: nothing grows past the budget.
	for _, id := range alive {
		st := nodes[id].n.Status()
		if st.Memory.Used > st.Memory.Budget {
			t.Errorf("node %s uses %d bytes over a %d budget", id, st.Memory.Used, st.Memory.Budget)
		}
		if st.Upload.Failures > 0 {
			t.Errorf("node %s had %d upload failures: %s", id, st.Upload.Failures, st.Upload.LastError)
		}
	}
}

// lab is a small harness for the join test.
type lab struct {
	t     *testing.T
	ctx   context.Context
	rtsp  *devlab.RTSPServer
	s3    *devlab.S3
	cams  []string
	udp   map[string]int
	nodes map[string]*runningNode
}

func newLab(t *testing.T, ctx context.Context, cams []string, ids []string) *lab {
	rtsp, err := devlab.StartRTSP("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(rtsp.Close)
	s3, err := devlab.StartS3("127.0.0.1:0", "cams")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s3.Close)
	l := &lab{t: t, ctx: ctx, rtsp: rtsp, s3: s3, cams: cams, udp: map[string]int{}, nodes: map[string]*runningNode{}}
	for _, id := range ids {
		l.udp[id] = freePort(t, "udp")
	}
	return l
}

func (l *lab) start(id string) {
	var peers []string
	for o, p := range l.udp {
		if o != id {
			peers = append(peers, fmt.Sprintf("127.0.0.1:%d", p))
		}
	}
	var pool strings.Builder
	fmt.Fprintf(&pool, "pool:\n  version: 1\n  storage:\n    type: s3\n    s3: {endpoint: %q, bucket: cams, access_key: k, secret_key: s, path_style: true}\n  cameras:\n", l.s3.URL)
	for _, c := range l.cams {
		fmt.Fprintf(&pool, "    %s: {url: %s, segment: {duration: 2s}}\n", c, l.rtsp.URL(c))
	}
	y := fmt.Sprintf("node: {id: %s}\napi: {listen: \"127.0.0.1:%d\"}\nmesh: {enabled: true, secret: %s, bind: \"127.0.0.1:%d\", multicast: \"off\", peers: [%s], heartbeat_interval: 200ms, failure_timeout: 1500ms, join_grace: 600ms, handoff_timeout: 10s}\n%s",
		id, freePort(l.t, "tcp"), secret, l.udp[id], strings.Join(peers, ", "), pool.String())
	cfg, err := config.Parse([]byte(y))
	if err != nil {
		l.t.Fatal(err)
	}
	n, err := node.New(cfg, logger().With("node", id))
	if err != nil {
		l.t.Fatal(err)
	}
	nctx, ncancel := context.WithCancel(l.ctx)
	rn := &runningNode{id: id, n: n, cancel: ncancel, done: make(chan struct{})}
	go api.New(n).ListenAndServe(nctx, cfg.API.Listen)
	go func() { defer close(rn.done); n.Run(nctx) }()
	l.nodes[id] = rn
}

func (l *lab) stopAll() {
	for _, rn := range l.nodes {
		rn.cancel()
		<-rn.done
	}
}

// streamers returns, per camera, the nodes that stream it right now.
func (l *lab) streamers() map[string][]string {
	out := map[string][]string{}
	for id, rn := range l.nodes {
		for _, c := range rn.n.Status().Cameras {
			if c.Here && c.Runtime != nil && c.Runtime.State == "streaming" {
				out[c.Name] = append(out[c.Name], id)
			}
		}
	}
	return out
}

func TestJoinRebalancesWithoutGap(t *testing.T) {
	if testing.Short() {
		t.Skip("end-to-end test")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cams := []string{"c0", "c1", "c2", "c3", "c4", "c5"}
	l := newLab(t, ctx, cams, []string{"a", "b", "c"})
	var publishers []*exec.Cmd
	defer func() {
		l.stopAll()
		cancel()
		for _, p := range publishers {
			p.Wait()
		}
	}()
	for _, c := range cams {
		cmd := devlab.TestCamera(ctx, l.rtsp.URL(c), "libx264")
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		publishers = append(publishers, cmd)
	}
	waitFor(t, 15*time.Second, "test cameras", func() bool {
		for _, c := range cams {
			if !l.rtsp.Ready(c) {
				return false
			}
		}
		return true
	})
	l.start("a")
	l.start("b")
	settled := func() bool {
		s := l.streamers()
		for _, c := range cams {
			if len(s[c]) != 1 {
				return false
			}
		}
		return true
	}
	waitFor(t, 30*time.Second, "two nodes to share the cameras", settled)
	before := l.streamers()

	// Watch for any moment a camera is not recorded while c joins.
	gaps := map[string]int{}
	stop := make(chan struct{})
	watched := make(chan struct{})
	go func() {
		defer close(watched)
		for {
			select {
			case <-stop:
				return
			case <-time.After(100 * time.Millisecond):
			}
			s := l.streamers()
			for _, c := range cams {
				if len(s[c]) == 0 {
					gaps[c]++
				}
			}
		}
	}()
	l.start("c")
	waitFor(t, 30*time.Second, "c to take its share", func() bool {
		s := l.streamers()
		n := 0
		for _, c := range cams {
			if len(s[c]) == 1 && s[c][0] == "c" {
				n++
			}
		}
		return n >= 1 && settled()
	})
	close(stop)
	<-watched
	after := l.streamers()
	t.Logf("before: %v", before)
	t.Logf("after:  %v", after)
	load := map[string]int{}
	for _, c := range cams {
		load[after[c][0]]++
		if after[c][0] != before[c][0] && after[c][0] != "c" {
			t.Errorf("camera %s moved between old nodes", c)
		}
	}
	for id, n := range load {
		if n > 3 {
			t.Errorf("node %s has %d of 6 cameras", id, n)
		}
	}
	for c, n := range gaps {
		t.Errorf("camera %s had no streaming node for ~%dms during the handoff", c, n*100)
	}
}
