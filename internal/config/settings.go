package config

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"gopkg.in/yaml.v3"
)

// Settings are the choices made in the UI. They win over the configuration
// file. Secrets that are the same as in the configuration are left out, so
// that renewing one there still works.
type Settings struct {
	PoolVersion int64             `yaml:"pool_version,omitempty"`
	Storage     *StorageConfig    `yaml:"storage,omitempty"`
	Memory      *MemorySettings   `yaml:"memory,omitempty"`
	Recording   *RecordingSetting `yaml:"recording,omitempty"`
	Files       *FileSetting      `yaml:"files,omitempty"`
	Limits      *LimitSetting     `yaml:"upload_limits,omitempty"`
	// Cameras hold what is set for single cameras.
	Cameras map[string]CameraSetting `yaml:"cameras,omitempty"`
	// Discovery is what finding cameras has led to.
	Discovery *DiscoverySettings `yaml:"discovery,omitempty"`
	// Extras switches off optional work, to save CPU.
	Extras *ExtraSetting `yaml:"extras,omitempty"`
	// GPU overrides node.gpu when set.
	GPU string `yaml:"gpu,omitempty"`
	// Alerts is who is emailed about trouble.
	Alerts *AlertConfig `yaml:"alerts,omitempty"`
}

// ExtraSetting switches off optional work. A missing value is on.
type ExtraSetting struct {
	// Enabled is the master detection switch; off stops motion analysis,
	// detections and events while recordings and uploads carry on.
	Enabled *bool `yaml:"enabled,omitempty"`
	// Motion analyses the video for motion, which needs ffmpeg.
	Motion *bool `yaml:"motion,omitempty"`
	// Detection follows what motion finds.
	Detection *bool `yaml:"detection,omitempty"`
	// Events keeps what detection found as events.
	Events *bool `yaml:"events,omitempty"`
	// People switches the people counter on; it is off unless set to true.
	People *bool `yaml:"people,omitempty"`
	// PauseOnBattery stops all detection while the device runs on its battery;
	// it is off unless set to true.
	PauseOnBattery *bool `yaml:"pause_on_battery,omitempty"`
	// Types switches single detection labels off; missing labels are on.
	Types map[string]bool `yaml:"types,omitempty"`
	// Cameras switches detection off for single cameras; missing cameras are on.
	Cameras map[string]bool `yaml:"cameras,omitempty"`
	// Groups combines the people counts of several cameras under one name.
	Groups map[string][]string `yaml:"groups,omitempty"`
	// Sensitivity tunes how readily motion and detection produce events.
	Sensitivity SensitivitySetting `yaml:"sensitivity,omitempty"`
}

// SensitivitySetting holds the detection page's sensitivity thresholds. A
// zero value means the camera or config default, so older settings files and
// payloads keep their previous behaviour.
type SensitivitySetting struct {
	// MotionThreshold is how much a pixel must change, 1 to 255. Higher
	// values are less sensitive; 0 uses the camera default (30).
	MotionThreshold int `yaml:"motion_threshold,omitempty"`
	// MotionArea is the smallest changed patch kept, 1 to 10000, in pixels
	// at the analysis frame height. Higher values ignore small noise; 0 uses
	// the camera default (10).
	MotionArea int `yaml:"motion_contour_area,omitempty"`
	// DetectionMinShare is the smallest motion box kept as a share of the
	// picture, 0 to 1. Higher values drop small flickers; 0 uses the default
	// (0.001, a tenth of a percent).
	DetectionMinShare float64 `yaml:"detection_min_share,omitempty"`
	// DetectionMinArea is the smallest detection box in analysed pixels, 0
	// to 1000000. When 0 the camera's own detection.min_area applies.
	DetectionMinArea int `yaml:"detection_min_area,omitempty"`
	// FaceMinSize is the smallest face looked for, in pixels, 8 to 1000. 0
	// uses the default (24).
	FaceMinSize int `yaml:"face_min_size,omitempty"`
	// PeopleMinSimilarity is how alike two faces must be to count as the
	// same person, 0 to 1. Higher is stricter; 0 uses the default (0.70).
	PeopleMinSimilarity float64 `yaml:"people_min_similarity,omitempty"`
	// FaceMergeSimilarity is how alike an unnamed face cluster must be to
	// another person to be merged into it, 0 to 1. 0 uses the default
	// (0.75); 1 switches merging off.
	FaceMergeSimilarity float64 `yaml:"face_merge_similarity,omitempty"`
	// PeopleWindowSeconds is how long a face counts toward the people
	// counter, in seconds, 1 to 3600. 0 uses the default (30).
	PeopleWindowSeconds int `yaml:"people_window_seconds,omitempty"`
}

// Effective returns the stored sensitivity with unset values filled from the
// defaults, so 0 and its default mean the same thing.
func (s SensitivitySetting) Effective() SensitivitySetting {
	if s.MotionThreshold == 0 {
		s.MotionThreshold = 30
	}
	if s.MotionArea == 0 {
		s.MotionArea = 10
	}
	if s.DetectionMinShare == 0 {
		s.DetectionMinShare = 0.001
	}
	if s.FaceMinSize == 0 {
		s.FaceMinSize = 24
	}
	if s.PeopleMinSimilarity == 0 {
		s.PeopleMinSimilarity = 0.70
	}
	if s.FaceMergeSimilarity == 0 {
		s.FaceMergeSimilarity = 0.75
	}
	if s.PeopleWindowSeconds == 0 {
		s.PeopleWindowSeconds = 30
	}
	return s
}

// Validate checks the ranges accepted by the Detection page. Zero is always
// valid and selects the default.
func (s SensitivitySetting) Validate() error {
	switch {
	case s.MotionThreshold < 0 || s.MotionThreshold > 255:
		return errors.New("Motion threshold must be 1 to 255.")
	case s.MotionArea < 0 || s.MotionArea > 10000:
		return errors.New("Minimum motion area must be 1 to 10000.")
	case !(s.DetectionMinShare >= 0 && s.DetectionMinShare <= 1):
		return errors.New("Minimum detection size must be 0 to 1.")
	case s.DetectionMinArea < 0 || s.DetectionMinArea > 1000000:
		return errors.New("Minimum detection area must be 0 to 1000000.")
	case s.FaceMinSize != 0 && (s.FaceMinSize < 8 || s.FaceMinSize > 1000):
		return errors.New("Face size must be 0 or 8 to 1000 pixels.")
	case !(s.PeopleMinSimilarity >= 0 && s.PeopleMinSimilarity <= 1):
		return errors.New("People match similarity must be 0 to 1.")
	case !(s.FaceMergeSimilarity >= 0 && s.FaceMergeSimilarity <= 1):
		return errors.New("Face merge similarity must be 0 to 1.")
	case s.PeopleWindowSeconds != 0 && (s.PeopleWindowSeconds < 1 || s.PeopleWindowSeconds > 3600):
		return errors.New("People time window must be 0 or 1 to 3600 seconds.")
	}
	return nil
}

// ApplyMotion returns a copy of M with the threshold and contour area
// overridden where the sensitivity sets them.
func (s SensitivitySetting) ApplyMotion(m MotionConfig) MotionConfig {
	if s.MotionThreshold != 0 {
		m.Threshold = s.MotionThreshold
	}
	if s.MotionArea != 0 {
		m.ContourArea = s.MotionArea
	}
	return m
}

// EnabledOn tells whether detection as a whole is switched on.
func (e ExtraSetting) EnabledOn() bool { return e.Enabled == nil || *e.Enabled }

// MotionOn tells whether motion analysis runs.
func (e ExtraSetting) MotionOn() bool { return e.Motion == nil || *e.Motion }

// DetectionOn tells whether detections are followed.
func (e ExtraSetting) DetectionOn() bool { return e.Detection == nil || *e.Detection }

// EventsOn tells whether detections are kept as events.
func (e ExtraSetting) EventsOn() bool { return e.Events == nil || *e.Events }

// PeopleOn tells whether the people counter is switched on. It is off unless
// people is explicitly set to true, so new and older installs default off.
func (e ExtraSetting) PeopleOn() bool { return e.People != nil && *e.People }

// PauseOnBatteryOn tells whether detection stops on battery power.
func (e ExtraSetting) PauseOnBatteryOn() bool { return e.PauseOnBattery != nil && *e.PauseOnBattery }

// TypeOn tells whether detections with this label are kept. A label that is
// not listed stays on; only an explicit false switches it off.
func (e ExtraSetting) TypeOn(label string) bool {
	on, ok := e.Types[label]
	return !ok || on
}

// CameraOn tells whether detection runs for this camera. A camera that is not
// listed stays on; only an explicit false switches it off.
func (e ExtraSetting) CameraOn(camera string) bool {
	on, ok := e.Cameras[camera]
	return !ok || on
}

// DiscoverySettings hold addresses only: how to sign in comes from the camera
// that a new one is like, so no password is stored twice.
type DiscoverySettings struct {
	Auto *bool `yaml:"auto,omitempty"`
	// Added are the cameras found, by name.
	Added map[string]AddedCamera `yaml:"added,omitempty"`
	// Manual are cameras added by URL in the UI, by name.
	Manual map[string]ManualCamera `yaml:"manual,omitempty"`
	// Renamed maps a configured camera's name to the name chosen in the UI.
	Renamed map[string]string `yaml:"renamed,omitempty"`
	// Moved gives configured cameras their new address.
	Moved map[string]string `yaml:"moved,omitempty"`
	// MACs tells a camera apart when its address changes.
	MACs map[string]string `yaml:"macs,omitempty"`
	// Ignored are devices that were removed by hand, by MAC or address.
	Ignored []string `yaml:"ignored,omitempty"`
}

// AddedCamera is one that was found on the network.
type AddedCamera struct {
	Address string `yaml:"address"` // host:port
	Like    string `yaml:"like"`
}

// ManualCamera is one that was added by URL in the UI.
type ManualCamera struct {
	URL  string `yaml:"url"`
	Like string `yaml:"like,omitempty"`
}

// ManualCameraConfig builds the camera for a manual addition, copying the
// settings of like when it exists or using safe defaults.
func ManualCameraConfig(rawURL, like string, p *PoolConfig) CameraConfig {
	if like != "" {
		if base, ok := p.Cameras[like]; ok {
			base.URL = rawURL
			base.FFmpeg.Inputs = nil
			return base
		}
	}
	on := true
	return CameraConfig{URL: rawURL, Enabled: &on, Upload: &on, Motion: MotionConfig{Enabled: &on}}
}

// FileSetting is how large uploaded files are.
type FileSetting struct {
	MinSize ByteSize `yaml:"min_size"`
	MaxWait Duration `yaml:"max_wait"`
}

// LimitSetting is how hard uploading may use the connection.
type LimitSetting struct {
	// MaxRate is in bytes a second, 0 = no limit.
	MaxRate     ByteSize `yaml:"max_rate"`
	Concurrency int      `yaml:"concurrency"`
}

// CameraSetting is one camera's share of memory. HotWindow 0 follows the rest.
type CameraSetting struct {
	HotWindow  Duration `yaml:"hot_window,omitempty"`
	MaxPending ByteSize `yaml:"max_pending"`
	// Audio overrides whether sound is kept; nil follows the configuration.
	Audio *bool `yaml:"audio,omitempty"`
	// Sound overrides sound detection; nil follows the configuration.
	Sound *SoundDetection `yaml:"sound_detection,omitempty"`
	// GPU overrides the graphics card; nil follows the configuration, and an
	// empty one the choice for all cameras.
	GPU *string `yaml:"gpu,omitempty"`
}

// Apply sets the cameras of p that it knows.
func ApplyCameras(set map[string]CameraSetting, p *PoolConfig) {
	for name, s := range set {
		cam, ok := p.Cameras[name]
		if !ok {
			continue
		}
		if s.HotWindow != 0 {
			cam.Buffer.HotWindow = s.HotWindow
		}
		cam.Buffer.MaxPending = s.MaxPending
		if s.Audio != nil {
			cam.Audio = *s.Audio
		}
		if s.Sound != nil {
			cam.SoundDetection = *s.Sound
		}
		if s.GPU != nil {
			cam.GPU = *s.GPU
		}
		p.Cameras[name] = cam
	}
}

// MemorySettings are the parts of MemoryConfig that can be set in the UI.
type MemorySettings struct {
	Min        ByteSize `yaml:"min"`
	Max        ByteSize `yaml:"max"`
	MaxPercent float64  `yaml:"max_percent"`
	Chunk      ByteSize `yaml:"chunk"`
}

// RecordingSetting applies to all cameras.
type RecordingSetting struct {
	Segment   Duration `yaml:"segment"`
	HotWindow Duration `yaml:"hot_window"`
}

// ReadSettings returns empty settings when there is no file yet.
func ReadSettings(path string) (Settings, error) {
	var s Settings
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	d := yaml.NewDecoder(bytes.NewReader(b))
	if err := d.Decode(&s); err != nil {
		return s, fmt.Errorf("%s: %w", path, err)
	}
	return s, nil
}

// Write replaces the file in one step, readable by this user only.
func (s Settings) Write(path string) error {
	b, err := yaml.Marshal(s)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".settings-*") // mode 0600
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(append([]byte("# Written by Aerie's settings page.\n"), b...))
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

// LoadSettings applies node.settings_file. When that cannot be used, the
// configuration stays as it was.
func (c *Config) LoadSettings() error {
	if c.Node.SettingsFile == "" {
		return nil
	}
	s, err := ReadSettings(c.Node.SettingsFile)
	if err != nil {
		return err
	}
	was := *c
	was.Pool.Cameras = maps.Clone(c.Pool.Cameras)
	c.FileStorage = c.Pool.Storage
	c.FileAlerts = c.Alerts
	c.FileCameras = maps.Clone(c.Pool.Cameras)
	s.Apply(c)
	c.ApplyDefaults()
	if err := c.Validate(); err != nil {
		*c = was
		return fmt.Errorf("%s: %w", c.Node.SettingsFile, err)
	}
	c.Saved = s
	return nil
}

// Apply lays the settings over the configuration.
func (s Settings) Apply(c *Config) {
	if s.GPU != "" {
		c.Node.GPU = s.GPU
	}
	if s.Storage != nil {
		st := *s.Storage
		st.FillSecrets(c.Pool.Storage)
		c.Pool.Storage = st
	}
	if s.Alerts != nil {
		a := *s.Alerts
		if a.Password == "" && a.SameLogin(c.Alerts) {
			a.Password = c.Alerts.Password
		}
		c.Alerts = a
	}
	if m := s.Memory; m != nil {
		c.Memory.Min, c.Memory.Max, c.Memory.MaxPercent, c.Memory.Chunk = m.Min, m.Max, m.MaxPercent, m.Chunk
	}
	if d := s.Discovery; d != nil {
		if d.Auto != nil {
			c.Discovery.Auto = *d.Auto
		}
		d.Apply(&c.Pool)
	}
	if s.Recording != nil {
		s.Recording.Apply(&c.Pool)
	}
	ApplyCameras(s.Cameras, &c.Pool)
	if f := s.Files; f != nil {
		c.Pool.Storage.MinFileSize, c.Pool.Storage.MaxFileWait = f.MinSize, f.MaxWait
	}
	if l := s.Limits; l != nil {
		c.Pool.Storage.MaxUploadRate, c.Pool.Storage.Concurrency = l.MaxRate, l.Concurrency
	}
	c.Pool.Version = max(c.Pool.Version, s.PoolVersion)
}

// Apply sets all cameras of p.
func (r RecordingSetting) Apply(p *PoolConfig) {
	for name, cam := range p.Cameras {
		cam.Segment.Duration, cam.Segment.MaxDuration = r.Segment, min(3*r.Segment, r.Segment+Duration(time.Minute))
		cam.Buffer.HotWindow = r.HotWindow
		p.Cameras[name] = cam
	}
}

// Apply renames cameras, follows moved ones and adds manual and found cameras.
func (d DiscoverySettings) Apply(p *PoolConfig) {
	if p.Cameras == nil {
		p.Cameras = map[string]CameraConfig{}
	}
	for from, to := range d.Renamed {
		if _, taken := p.Cameras[to]; taken {
			continue
		}
		if cam, ok := p.Cameras[from]; ok {
			p.Cameras[to] = cam
			delete(p.Cameras, from)
		}
	}
	for name, address := range d.Moved {
		if cam, ok := p.Cameras[name]; ok {
			if u, ok := withHost(cam.URL, address); ok {
				cam.URL = u
				p.Cameras[name] = cam
			}
		}
	}
	for name, a := range d.Manual {
		if _, ok := p.Cameras[name]; ok || a.URL == "" {
			continue
		}
		p.Cameras[name] = ManualCameraConfig(a.URL, a.Like, p)
	}
	for name, a := range d.Added {
		if _, ok := p.Cameras[name]; ok {
			continue
		}
		if cam, ok := p.Cameras[a.Like]; ok {
			if u, ok := withHost(cam.URL, a.Address); ok {
				cam.URL, cam.FFmpeg.Inputs = u, nil
				p.Cameras[name] = cam
			}
		}
	}
}

func withHost(raw, host string) (string, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", false
	}
	u.Host = host
	return u.String(), true
}
