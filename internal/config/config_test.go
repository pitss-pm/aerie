package config

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestExampleConfigParses(t *testing.T) {
	for _, k := range []string{"AERIE_MESH_SECRET", "AERIE_API_TOKEN", "AERIE_S3_ACCESS_KEY", "AERIE_S3_SECRET_KEY", "AERIE_CAM_PASSWORD"} {
		t.Setenv(k, "value-long-enough-for-a-secret")
	}
	data, err := os.ReadFile("../../config/config.example.yml")
	if err != nil {
		t.Fatal(err)
	}
	c, err := Parse(data)
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Pool.Cameras["driveway"].URL; got != "rtsp://192.168.1.21:554/h264Preview_01_main" {
		t.Errorf("configured input not used: %q", got)
	}
	if c.Pool.Cameras["driveway"].EffectiveSource() != "ffmpeg" {
		t.Error("input_args should select ffmpeg")
	}
	if c.Pool.Cameras["front_door"].EffectiveSource() != "rtsp" {
		t.Error("plain rtsp url should use the native reader")
	}
	if !strings.Contains(c.Pool.Cameras["front_door"].URL, "value-long-enough") {
		t.Error("env var not expanded")
	}
	if c.Pool.Cameras["nursery"].UploadEnabled() {
		t.Error("upload: false ignored")
	}
	if c.Pool.Cameras["nursery"].Buffer.HotWindow.D() != 5*time.Minute {
		t.Error("hot_window not parsed")
	}
	if c.Memory.Min != 256<<20 || c.Memory.Max != 2<<30 {
		t.Errorf("memory sizes: %d %d", c.Memory.Min, c.Memory.Max)
	}
}

func TestMissingEnvIsAnError(t *testing.T) {
	_, err := Parse([]byte("pool:\n  cameras:\n    a: {url: \"rtsp://{AERIE_NOPE}@x\"}\n"))
	if err == nil || !strings.Contains(err.Error(), "AERIE_NOPE") {
		t.Fatalf("got %v", err)
	}
}

func TestDefaults(t *testing.T) {
	c, err := Parse([]byte("node: {id: n1}\npool:\n  cameras:\n    a: {url: rtsp://x/y, motion: {enabled: true}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	cam := c.Pool.Cameras["a"]
	if cam.Segment.Duration.D() != 10*time.Second || cam.Segment.MaxDuration.D() != 30*time.Second {
		t.Errorf("segment defaults %v %v", cam.Segment.Duration.D(), cam.Segment.MaxDuration.D())
	}
	if c.Pool.Storage.Type != "discard" || c.Memory.Min != 64<<20 {
		t.Error("defaults not applied")
	}
	if cam.Motion.ImproveContrast == nil || *cam.Motion.ImproveContrast {
		t.Error("improve_contrast must default off to avoid false motion")
	}
	on, err := Parse([]byte("node: {id: n1}\npool:\n  cameras:\n    a: {url: rtsp://x/y, motion: {enabled: true, improve_contrast: true}}\n"))
	if err != nil || on.Pool.Cameras["a"].Motion.ImproveContrast == nil || !*on.Pool.Cameras["a"].Motion.ImproveContrast {
		t.Errorf("explicit improve_contrast true was lost: %v", err)
	}
}

func TestValidation(t *testing.T) {
	bad := map[string]string{
		"short mesh secret": "mesh: {enabled: true, secret: short}\n",
		"max below min":     "memory: {min: 1GiB, max: 1MiB}\n",
		"bad camera name":   "pool:\n  cameras:\n    \"a b\": {url: rtsp://x}\n",
		"no url":            "pool:\n  cameras:\n    a: {}\n",
		"bad storage":       "pool: {storage: {type: ftp}}\n",
		"unknown field":     "memroy: {min: 1MiB}\n",
		"http needs key":    "pool: {storage: {type: http, http: {url: \"https://x/\"}}}\n",
	}
	for name, y := range bad {
		if _, err := Parse([]byte("node: {id: n}\n" + y)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestByteSizes(t *testing.T) {
	cases := map[string]int64{"512": 512, "1KiB": 1024, "1.5GiB": 3 << 29, "256M": 256 << 20, "1GB": 1e9, "2 MiB": 2 << 20}
	for in, want := range cases {
		if got, err := ParseByteSize(in); err != nil || got != want {
			t.Errorf("%s: %d %v", in, got, err)
		}
	}
	if _, err := ParseByteSize("12 parsecs"); err == nil {
		t.Error("accepted bad unit")
	}
}

func TestPoolHashAndNewer(t *testing.T) {
	a, _ := ParsePool([]byte("version: 3\ncameras:\n  x: {url: rtsp://a}\n"))
	b, _ := ParsePool([]byte("version: 3\ncameras:\n  x: {url: rtsp://b}\n"))
	if a.Hash() == b.Hash() {
		t.Fatal("different pools hash the same")
	}
	// Same version, different content: every node picks the same winner.
	if Newer(a.Version, a.Hash(), b.Version, b.Hash()) == Newer(b.Version, b.Hash(), a.Version, a.Hash()) {
		t.Fatal("tie break is not antisymmetric")
	}
	if !Newer(4, "", 3, "ffff") {
		t.Fatal("higher version must win")
	}
	// Defaults are idempotent, so a pool keeps its hash across the mesh.
	data, _ := a.Marshal()
	again, err := ParsePool(data)
	if err != nil || again.Hash() != a.Hash() {
		t.Fatalf("hash changed after a round trip: %v", err)
	}
}

// A new node must not talk the others into its empty pool.
func TestBlankPoolNeverWins(t *testing.T) {
	blank, full := &PoolConfig{}, &PoolConfig{Cameras: map[string]CameraConfig{"yard": {URL: "rtsp://x/1"}}}
	blank.ApplyDefaults()
	full.ApplyDefaults()
	if Newer(blank.Version, blank.Hash(), full.Version, full.Hash()) || !Newer(full.Version, full.Hash(), blank.Version, blank.Hash()) {
		t.Error("a blank pool won the tie")
	}
	blank.Version = 1 // emptied on purpose
	if !Newer(blank.Version, blank.Hash(), full.Version, full.Hash()) {
		t.Error("a pool cannot be emptied")
	}
}

// The re-identification threshold defaults to 0.6 only when a detector is set,
// and an explicit value is kept.
func TestDetectorSamePersonDefault(t *testing.T) {
	c, err := Parse([]byte("node: {id: n, detector: {url: \"http://127.0.0.1:5090\"}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Node.Detector.SamePerson; got != 0.6 {
		t.Fatalf("same_person default = %v, want 0.6", got)
	}

	c, err = Parse([]byte("node: {id: n, detector: {url: \"http://127.0.0.1:5090\", same_person: 0.8}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Node.Detector.SamePerson; got != 0.8 {
		t.Fatalf("same_person = %v, want 0.8", got)
	}

	// Without a detector there is nothing to compare.
	c, err = Parse([]byte("node: {id: n}\n"))
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Node.Detector.SamePerson; got != 0 {
		t.Fatalf("same_person without a detector = %v, want 0", got)
	}
}
