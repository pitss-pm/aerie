package e2e

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"aerie/internal/api"
	"aerie/internal/config"
	"aerie/internal/devlab"
	"aerie/internal/node"
	"aerie/internal/nvr"
)

// TestDiscovery finds a second camera like the configured one, leaves a
// different device alone, and remembers both additions and removals.
func TestDiscovery(t *testing.T) {
	if testing.Short() {
		t.Skip("end-to-end test")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	ctx, cancel := context.WithCancel(context.Background())
	var pubs []*exec.Cmd
	var servers []*devlab.RTSPServer
	defer func() {
		cancel()
		for _, p := range pubs {
			p.Wait()
		}
		for _, s := range servers {
			s.Close()
		}
	}()
	for range 2 {
		s, err := devlab.StartRTSP("127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		servers = append(servers, s)
		p := devlab.TestCamera(ctx, s.URL("live"), "libx264")
		if err := p.Start(); err != nil {
			t.Fatal(err)
		}
		pubs = append(pubs, p)
	}
	waitFor(t, 15*time.Second, "test cameras", func() bool { return servers[0].Ready("live") && servers[1].Ready("live") })

	// Something else that speaks RTSP, but is not the same kind of device.
	other, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	asked := make(chan string, 16)
	go func() {
		for {
			c, err := other.Accept()
			if err != nil {
				return
			}
			line, _ := bufio.NewReader(c).ReadString('\n')
			asked <- line
			io.WriteString(c, "RTSP/1.0 200 OK\r\nCSeq: 1\r\nServer: toaster\r\n\r\n")
			c.Close()
		}
	}()

	s3, err := devlab.StartS3("127.0.0.1:0", "cams")
	if err != nil {
		t.Fatal(err)
	}
	defer s3.Close()
	first, second := servers[0].URL("live"), strings.TrimSuffix(strings.TrimPrefix(servers[1].URL("live"), "rtsp://"), "/live")
	fc, err := nvr.Parse([]byte(fmt.Sprintf("cameras:\n  yard_1: {ffmpeg: {inputs: [{path: %q, roles: [record]}]}}\n", first)))
	if err != nil {
		t.Fatal(err)
	}
	settings := filepath.Join(t.TempDir(), "settings.yml")
	port := freePort(t, "tcp")
	start := func() (*node.Node, func()) {
		cfg, err := config.Parse([]byte(fmt.Sprintf(`node: {id: n, settings_file: %q}
memory: {min: 32MiB, max: 128MiB}
api: {listen: "127.0.0.1:%d", token: secret}
pool:
  storage: {type: s3, s3: {endpoint: %q, bucket: cams, access_key: k, secret_key: s, path_style: true}}
  cameras:
    yard_1: {url: %q, segment: {duration: 2s}}`, settings, port, s3.URL, first)))
		if err != nil {
			t.Fatal(err)
		}
		if err := cfg.LoadSettings(); err != nil {
			t.Fatal(err)
		}
		n, err := node.New(cfg, logger())
		if err != nil {
			t.Fatal(err)
		}
		n.SetCandidates(func() []string { return []string{second, other.Addr().String()} })
		nctx, stop := context.WithCancel(ctx)
		srv := api.New(n)
		srv.EnableNVR(fc, "", logger())
		served, ran := make(chan struct{}), make(chan struct{})
		go func() { defer close(served); srv.ListenAndServe(nctx, cfg.API.Listen) }()
		go func() { defer close(ran); n.Run(nctx) }()
		return n, func() { stop(); <-ran; <-served }
	}
	get := func(path string) string {
		req, _ := http.NewRequest("GET", fmt.Sprintf("http://127.0.0.1:%d%s", port, path), nil)
		req.Header.Set("Authorization", "Bearer secret")
		r, err := http.DefaultClient.Do(req)
		if err != nil {
			return ""
		}
		defer r.Body.Close()
		b, _ := io.ReadAll(r.Body)
		return string(b)
	}

	n, stop := start()
	// Off by default: it is only shown.
	n.Discover(ctx)
	if d := n.Discovery(); len(d.Found) != 1 || d.Found[0].Address != second || d.Found[0].Problem != "" || len(n.Pool().Cameras) != 1 {
		t.Fatalf("%+v", d)
	}
	if err := n.SetAutoDiscovery(true); err != nil {
		t.Fatal(err)
	}
	_, p, _ := net.SplitHostPort(second)
	name := "yard_" + p
	waitFor(t, 20*time.Second, "the camera to be added and recorded", func() bool {
		return n.Status().Archive.Cameras[name].Recordings >= 1
	})
	if c := get("/api/config"); !strings.Contains(c, `"`+name+`"`) {
		t.Fatal("the UI does not know the camera")
	}
	if a := <-asked; !strings.HasPrefix(a, "OPTIONS") || len(asked) > 3 {
		t.Errorf("the other device was asked for more than what it is: %q", a)
	}
	stop()

	n, stop = start()
	if len(n.Pool().Cameras) != 2 {
		t.Fatal("forgotten at the restart:", n.Pool().CameraNames())
	}
	if err := n.RemoveCamera("yard_1"); err == nil {
		t.Error("removed a configured camera")
	}
	if err := n.RemoveCamera(name); err != nil {
		t.Fatal(err)
	}
	n.Discover(ctx)
	if d := n.Discovery(); len(n.Pool().Cameras) != 1 || len(d.Found) != 0 {
		t.Fatalf("came back: %v %+v", n.Pool().CameraNames(), d)
	}
	stop()
	n, stop = start()
	defer stop()
	if len(n.Pool().Cameras) != 1 {
		t.Fatal("came back after a restart")
	}
}

// TestCameraMoves follows a camera to a new address when its old one is silent,
// as happens when it joins a phone's hotspot.
func TestCameraMoves(t *testing.T) {
	if testing.Short() {
		t.Skip("end-to-end test")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	ctx, cancel := context.WithCancel(context.Background())
	s, err := devlab.StartRTSP("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	p := devlab.TestCamera(ctx, s.URL("live"), "libx264")
	if err := p.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cancel(); p.Wait() }()
	waitFor(t, 15*time.Second, "test camera", func() bool { return s.Ready("live") })

	found := strings.TrimSuffix(strings.TrimPrefix(s.URL("live"), "rtsp://"), "/live")
	// Where it was: the same port on an address where nothing answers.
	_, port, _ := net.SplitHostPort(found)
	old := net.JoinHostPort("127.0.0.77", port)
	cfg, err := config.Parse([]byte(fmt.Sprintf(`node: {id: phone}
memory: {min: 32MiB, max: 64MiB}
pool:
  cameras:
    yard: {url: "rtsp://%s/live"}`, old)))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, logger())
	if err != nil {
		t.Fatal(err)
	}
	n.SetCandidates(func() []string { return []string{found} })
	n.Discover(ctx) // automatic adding is off, but a known camera is followed
	cams := n.Pool().Cameras
	if len(cams) != 1 || cams["yard"].URL != "rtsp://"+found+"/live" {
		t.Fatalf("%+v %+v", cams, n.Discovery())
	}
}
