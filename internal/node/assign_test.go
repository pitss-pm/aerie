package node

import (
	"testing"

	"aerie/internal/config"
	"aerie/internal/placement"
)

func TestMotionCamerasStayOnFullNodes(t *testing.T) {
	on := true
	pool := &config.PoolConfig{Cameras: map[string]config.CameraConfig{}}
	for _, n := range []string{"a", "b", "c", "d"} {
		pool.Cameras[n] = config.CameraConfig{URL: "rtsp://x/" + n, Motion: config.MotionConfig{Enabled: &on}}
	}
	server := placement.Node{ID: "server", Weight: 1, HasFFmpeg: true}
	phone := placement.Node{ID: "phone", Weight: 1}
	for name, owner := range assignCameras(pool, []placement.Node{server, phone}) {
		if owner != "server" {
			t.Errorf("%s went to %s", name, owner)
		}
	}
	// The phone takes over when the server is gone.
	got := assignCameras(pool, []placement.Node{phone})
	for name := range pool.Cameras {
		if got[name] != "phone" {
			t.Errorf("%s: %q", name, got[name])
		}
	}
	server.Draining = true
	for name, owner := range assignCameras(pool, []placement.Node{server, phone}) {
		if owner != "phone" {
			t.Errorf("%s stayed on a draining node: %s", name, owner)
		}
	}
}
