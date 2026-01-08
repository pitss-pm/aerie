package config

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"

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
		cam.Segment.Duration, cam.Segment.MaxDuration = r.Segment, 3*r.Segment
		cam.Buffer.HotWindow = r.HotWindow
		p.Cameras[name] = cam
	}
}
