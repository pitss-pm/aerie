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
	// Cameras hold what is set for single cameras.
	Cameras map[string]CameraSetting `yaml:"cameras,omitempty"`
	// Discovery is what finding cameras has led to.
	Discovery *DiscoverySettings `yaml:"discovery,omitempty"`
	// Extras switches off optional work, to save CPU.
	Extras *ExtraSetting `yaml:"extras,omitempty"`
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
	// Types switches single detection labels off; missing labels are on.
	Types map[string]bool `yaml:"types,omitempty"`
	// Cameras switches detection off for single cameras; missing cameras are on.
	Cameras map[string]bool `yaml:"cameras,omitempty"`
}

// EnabledOn tells whether detection as a whole is switched on.
func (e ExtraSetting) EnabledOn() bool { return e.Enabled == nil || *e.Enabled }

// MotionOn tells whether motion analysis runs.
func (e ExtraSetting) MotionOn() bool { return e.Motion == nil || *e.Motion }

// DetectionOn tells whether detections are followed.
func (e ExtraSetting) DetectionOn() bool { return e.Detection == nil || *e.Detection }

// EventsOn tells whether detections are kept as events.
func (e ExtraSetting) EventsOn() bool { return e.Events == nil || *e.Events }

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

// FileSetting is how large uploaded files are.
type FileSetting struct {
	MinSize ByteSize `yaml:"min_size"`
	MaxWait Duration `yaml:"max_wait"`
}

// CameraSetting is one camera's share of memory. HotWindow 0 follows the rest.
type CameraSetting struct {
	HotWindow  Duration `yaml:"hot_window,omitempty"`
	MaxPending ByteSize `yaml:"max_pending"`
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
	if s.Storage != nil {
		st := *s.Storage
		st.FillSecrets(c.Pool.Storage)
		c.Pool.Storage = st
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

// Apply adds the found cameras to p and gives moved ones their address.
func (d DiscoverySettings) Apply(p *PoolConfig) {
	for name, address := range d.Moved {
		if cam, ok := p.Cameras[name]; ok {
			if u, ok := withHost(cam.URL, address); ok {
				cam.URL = u
				p.Cameras[name] = cam
			}
		}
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
