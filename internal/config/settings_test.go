package config

import (
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestSettings(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	parse := func(token string) *Config {
		c, err := Parse([]byte(`node: {id: n, settings_file: ` + file + `}
pool:
  version: 3
  storage: {type: gdrive, gdrive: {client_id: id, client_secret: hush, refresh_token: ` + token + `}}
  cameras: {yard: {url: "rtsp://x/1"}}`))
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	c := parse("first")
	if err := c.LoadSettings(); err != nil || c.Pool.Storage.Type != "gdrive" {
		t.Fatal("without a file:", err)
	}
	st := c.Pool.Storage
	st.Prefix = "new"
	st.DropSecrets(c.FileStorage)
	s := Settings{PoolVersion: 7, Storage: &st, Memory: &MemorySettings{Min: 64 << 20, Max: 1 << 30, MaxPercent: 40, Chunk: 32 << 10},
		Recording: &RecordingSetting{Segment: Duration(20 * time.Second), HotWindow: Duration(time.Minute)}}
	if err := s.Write(file); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(file)
	i, _ := os.Stat(file)
	if strings.Contains(string(b), "first") || strings.Contains(string(b), "hush") || i.Mode().Perm() != 0o600 {
		t.Fatalf("%v %s", i.Mode(), b)
	}
	// The token was renewed in the configuration meanwhile.
	c = parse("second")
	if err := c.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	p := c.Pool
	if p.Version != 7 || p.Storage.Prefix != "new" || p.Storage.GDrive.RefreshToken != "second" || p.Storage.GDrive.ClientSecret != "hush" ||
		c.Memory.Max != 1<<30 || p.Cameras["yard"].Segment.Duration.D() != 20*time.Second || p.Cameras["yard"].Buffer.HotWindow.D() != time.Minute {
		t.Fatalf("%+v", c)
	}
	os.WriteFile(file, []byte("storage: {type: nonsense}"), 0o600)
	c = parse("second")
	if err := c.LoadSettings(); err == nil || c.Pool.Storage.Type != "gdrive" || c.Pool.Version != 3 {
		t.Fatal("broken settings were used:", err)
	}
}

func TestCameraAndFileSettings(t *testing.T) {
	c, err := Parse([]byte(`node: {id: n}
pool: {cameras: {yard: {url: "rtsp://x/1"}, door: {url: "rtsp://x/2"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	s := Settings{Recording: &RecordingSetting{Segment: Duration(10 * time.Second), HotWindow: Duration(20 * time.Second)},
		Cameras: map[string]CameraSetting{"yard": {HotWindow: Duration(time.Minute), MaxPending: 64 << 20}, "gone": {}},
		Files:   &FileSetting{MinSize: 4 << 20, MaxWait: Duration(2 * time.Minute)}}
	s.Apply(c)
	c.ApplyDefaults()
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	y, d := c.Pool.Cameras["yard"].Buffer, c.Pool.Cameras["door"].Buffer
	if y.HotWindow.D() != time.Minute || y.MaxPending != 64<<20 || d.HotWindow.D() != 20*time.Second || len(c.Pool.Cameras) != 2 || c.Pool.Storage.MinFileSize != 4<<20 {
		t.Fatalf("%+v %+v %+v", y, d, c.Pool.Storage)
	}
	if ValidFiles(512<<20, Duration(time.Minute)) == nil || ValidFiles(0, Duration(2*time.Hour)) == nil {
		t.Error("accepted bad file settings")
	}
}

func TestDiscoveryManualAndRename(t *testing.T) {
	c, err := Parse([]byte(`node: {id: n}
pool: {cameras: {yard: {url: "rtsp://x/1", motion: {enabled: true}}, door: {url: "rtsp://x/2"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	s := Settings{Discovery: &DiscoverySettings{
		Renamed: map[string]string{"yard": "front"},
		Moved:   map[string]string{"front": "10.0.0.5:554"},
		Manual:  map[string]ManualCamera{"gate": {URL: "rtsp://10.0.0.9/live", Like: "front"}},
	}}
	s.Apply(c)
	c.ApplyDefaults()
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	if _, old := c.Pool.Cameras["yard"]; old {
		t.Fatal("old name was kept after rename")
	}
	front, ok := c.Pool.Cameras["front"]
	if !ok || front.URL != "rtsp://10.0.0.5:554/1" {
		t.Fatalf("front after rename and move: %+v ok=%v", front, ok)
	}
	gate, ok := c.Pool.Cameras["gate"]
	if !ok || gate.URL != "rtsp://10.0.0.9/live" || gate.Motion.Enabled == nil || !*gate.Motion.Enabled {
		t.Fatalf("manual camera: %+v ok=%v", gate, ok)
	}
	// Without a template the manual camera still gets safe defaults.
	c2, err := Parse([]byte(`node: {id: n}`))
	if err != nil {
		t.Fatal(err)
	}
	(Settings{Discovery: &DiscoverySettings{Manual: map[string]ManualCamera{"cam": {URL: "rtsp://10.0.0.10/live"}}}}).Apply(c2)
	c2.ApplyDefaults()
	if err := c2.Validate(); err != nil {
		t.Fatal(err)
	}
	if cam, ok := c2.Pool.Cameras["cam"]; !ok || cam.URL == "" || !cam.IsEnabled() || !cam.UploadEnabled() || !cam.Motion.On() {
		t.Fatalf("default manual camera: %+v", c2.Pool.Cameras)
	}
}

func TestExtrasSwitchesAndPersistence(t *testing.T) {
	var zero ExtraSetting
	if !zero.EnabledOn() || !zero.MotionOn() || !zero.DetectionOn() || !zero.EventsOn() ||
		!zero.TypeOn("person") || !zero.CameraOn("yard") {
		t.Fatalf("missing switches must stay on: %+v", zero)
	}
	off, on := false, true
	e := ExtraSetting{Enabled: &off, Motion: &on, Types: map[string]bool{"person": false, "car": true},
		Cameras: map[string]bool{"yard": false, "door": true}}
	if e.EnabledOn() || !e.MotionOn() || !e.DetectionOn() || !e.EventsOn() {
		t.Fatalf("master/types switches: %+v", e)
	}
	if e.TypeOn("person") || !e.TypeOn("car") || !e.TypeOn("dog") {
		t.Fatalf("type switches: %+v", e.Types)
	}
	if e.CameraOn("yard") || !e.CameraOn("door") || !e.CameraOn("gate") {
		t.Fatalf("camera switches: %+v", e.Cameras)
	}

	file := filepath.Join(t.TempDir(), "settings.yml")
	if err := (Settings{Extras: &e}).Write(file); err != nil {
		t.Fatal(err)
	}
	got, err := ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if got.Extras == nil || got.Extras.EnabledOn() || !got.Extras.MotionOn() ||
		got.Extras.TypeOn("person") || !got.Extras.TypeOn("car") || !got.Extras.TypeOn("dog") ||
		got.Extras.CameraOn("yard") || !got.Extras.CameraOn("door") || !got.Extras.CameraOn("gate") {
		t.Fatalf("extras did not round-trip: %+v", got.Extras)
	}

	// Older settings files without the newer fields stay fully on.
	old := filepath.Join(t.TempDir(), "old.yml")
	if err := os.WriteFile(old, []byte("extras: {motion: true, detection: false, events: true}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err = ReadSettings(old)
	if err != nil {
		t.Fatal(err)
	}
	if got.Extras == nil || !got.Extras.EnabledOn() || !got.Extras.MotionOn() || got.Extras.DetectionOn() ||
		!got.Extras.EventsOn() || !got.Extras.TypeOn("person") || !got.Extras.CameraOn("yard") {
		t.Fatalf("old extras did not keep defaults: %+v", got.Extras)
	}
	if got.Extras.Sensitivity != (SensitivitySetting{}) {
		t.Fatalf("old extras gained sensitivity settings: %+v", got.Extras.Sensitivity)
	}
}

// Pause on battery is off unless it was explicitly turned on, and keeps its
// value in the settings file.
func TestPauseOnBatterySetting(t *testing.T) {
	var zero ExtraSetting
	if zero.PauseOnBatteryOn() {
		t.Fatal("pause on battery must default off")
	}
	off, on := false, true
	if (ExtraSetting{PauseOnBattery: &off}).PauseOnBatteryOn() {
		t.Fatal("explicit off read as on")
	}
	if !(ExtraSetting{PauseOnBattery: &on}).PauseOnBatteryOn() {
		t.Fatal("explicit on read as off")
	}

	file := filepath.Join(t.TempDir(), "settings.yml")
	if err := (Settings{Extras: &ExtraSetting{PauseOnBattery: &on}}).Write(file); err != nil {
		t.Fatal(err)
	}
	got, err := ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if got.Extras == nil || !got.Extras.PauseOnBatteryOn() {
		t.Fatalf("pause on battery did not round-trip: %+v", got.Extras)
	}
	// The documented key is the one in the file.
	if err := os.WriteFile(file, []byte("extras: {pause_on_battery: true}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err = ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if got.Extras == nil || !got.Extras.PauseOnBatteryOn() {
		t.Fatalf("pause_on_battery key not read: %+v", got.Extras)
	}
}

func TestSensitivitySetting(t *testing.T) {
	var zero SensitivitySetting
	if err := zero.Validate(); err != nil {
		t.Fatalf("zero sensitivity must be valid: %v", err)
	}
	if eff := zero.Effective(); eff.MotionThreshold != 30 || eff.MotionArea != 10 || eff.DetectionMinShare != 0.001 || eff.DetectionMinArea != 0 ||
		eff.FaceMergeSimilarity != 0.75 {
		t.Fatalf("defaults: %+v", eff)
	}

	set := SensitivitySetting{MotionThreshold: 50, MotionArea: 40, DetectionMinShare: 0.005, DetectionMinArea: 120,
		FaceMinSize: 40, PeopleMinSimilarity: 0.8, FaceMergeSimilarity: 0.9, PeopleWindowSeconds: 45}
	if err := set.Validate(); err != nil {
		t.Fatalf("valid sensitivity rejected: %v", err)
	}
	if eff := set.Effective(); eff != set {
		t.Fatalf("effective changed stored values: %+v", eff)
	}

	// New people/face thresholds default when unset and validate their ranges.
	def := zero.Effective()
	if def.FaceMinSize != 24 || def.PeopleMinSimilarity != 0.70 || def.FaceMergeSimilarity != 0.75 || def.PeopleWindowSeconds != 30 {
		t.Fatalf("face defaults: %+v", def)
	}
	if eff := (SensitivitySetting{FaceMinSize: 8, PeopleMinSimilarity: 0.01, FaceMergeSimilarity: 0.01, PeopleWindowSeconds: 1}).Effective(); eff.FaceMinSize != 8 ||
		eff.PeopleMinSimilarity != 0.01 || eff.FaceMergeSimilarity != 0.01 || eff.PeopleWindowSeconds != 1 {
		t.Fatalf("explicit face settings overridden: %+v", eff)
	}
	for _, ok := range []SensitivitySetting{
		{FaceMinSize: 8, PeopleMinSimilarity: 0, FaceMergeSimilarity: 0, PeopleWindowSeconds: 0},
		{FaceMinSize: 1000, PeopleMinSimilarity: 1, FaceMergeSimilarity: 1, PeopleWindowSeconds: 3600},
	} {
		if err := ok.Validate(); err != nil {
			t.Errorf("face boundary rejected %+v: %v", ok, err)
		}
	}
	for _, badS := range []SensitivitySetting{
		{FaceMinSize: -1}, {FaceMinSize: 7}, {FaceMinSize: 1001},
		{PeopleMinSimilarity: -0.01}, {PeopleMinSimilarity: 1.01}, {PeopleMinSimilarity: math.NaN()},
		{FaceMergeSimilarity: -0.01}, {FaceMergeSimilarity: 1.01}, {FaceMergeSimilarity: math.NaN()},
		{PeopleWindowSeconds: -1}, {PeopleWindowSeconds: 3601},
	} {
		if err := badS.Validate(); err == nil {
			t.Errorf("invalid face setting accepted: %+v", badS)
		}
	}
	var noPeople ExtraSetting
	if noPeople.PeopleOn() {
		t.Fatal("people counter must default off")
	}
	offPeople, onPeople := false, true
	if (ExtraSetting{People: &offPeople}).PeopleOn() || !(ExtraSetting{People: &onPeople}).PeopleOn() {
		t.Fatal("people switch does not follow its pointer")
	}

	bad := []struct {
		name string
		s    SensitivitySetting
	}{
		{"threshold negative", SensitivitySetting{MotionThreshold: -1}},
		{"threshold too high", SensitivitySetting{MotionThreshold: 256}},
		{"motion area negative", SensitivitySetting{MotionArea: -1}},
		{"motion area too high", SensitivitySetting{MotionArea: 10001}},
		{"share negative", SensitivitySetting{DetectionMinShare: -0.1}},
		{"share above one", SensitivitySetting{DetectionMinShare: 1.1}},
		{"min area negative", SensitivitySetting{DetectionMinArea: -1}},
		{"min area too high", SensitivitySetting{DetectionMinArea: 1000001}},
	}
	for _, tc := range bad {
		if err := tc.s.Validate(); err == nil {
			t.Errorf("%s: accepted %+v", tc.name, tc.s)
		}
	}
	// Boundary values are accepted.
	for _, ok := range []SensitivitySetting{
		{MotionThreshold: 1, MotionArea: 1, DetectionMinShare: 1e-9, DetectionMinArea: 0},
		{MotionThreshold: 255, MotionArea: 10000, DetectionMinShare: 1, DetectionMinArea: 1000000},
	} {
		if err := ok.Validate(); err != nil {
			t.Errorf("boundary rejected %+v: %v", ok, err)
		}
	}

	motion := MotionConfig{Threshold: 12, ContourArea: 7, FPS: 5}
	got := set.ApplyMotion(motion)
	if got.Threshold != 50 || got.ContourArea != 40 || got.FPS != 5 {
		t.Fatalf("apply overrides: %+v", got)
	}
	if motion.Threshold != 12 || motion.ContourArea != 7 {
		t.Fatalf("apply mutated its input: %+v", motion)
	}
	if got := zero.ApplyMotion(motion); !reflect.DeepEqual(got, motion) {
		t.Fatalf("zero sensitivity changed motion config: %+v", got)
	}
	if got := (SensitivitySetting{MotionThreshold: 55}).ApplyMotion(motion); got.Threshold != 55 || got.ContourArea != 7 {
		t.Fatalf("partial override: %+v", got)
	}

	// Sensitivity round-trips through the settings file under extras.
	file := filepath.Join(t.TempDir(), "settings.yml")
	e := ExtraSetting{People: &onPeople, Groups: map[string][]string{"outside": {"yard", "door"}}, Sensitivity: set}
	if err := (Settings{Extras: &e}).Write(file); err != nil {
		t.Fatal(err)
	}
	read, err := ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if read.Extras == nil || read.Extras.Sensitivity != set || !read.Extras.PeopleOn() ||
		!reflect.DeepEqual(read.Extras.Groups, map[string][]string{"outside": {"yard", "door"}}) {
		t.Fatalf("sensitivity did not round-trip: %+v", read.Extras)
	}
}
