package archive

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"aerie/internal/config"
	"aerie/internal/upload"
)

// Settings are the retention choices made in the UI. They are stored next to
// the recordings, so they survive a restart and every node sees them, and
// they replace what the configuration says.
type Settings struct {
	Enabled bool    `json:"enabled"`
	Days    float64 `json:"days"`     // 0 = no age limit
	MaxSize int64   `json:"max_size"` // bytes, 0 = no limit
	MinFree int64   `json:"min_free"` // bytes, 0 = not checked
	// QuietDays is how long to keep video without motion, 0 = like the rest.
	QuietDays float64 `json:"quiet_days"`
	// CameraDays overrides Days for some cameras.
	CameraDays map[string]float64 `json:"camera_days"`
}

// Validate rejects settings that cannot be meant.
func (s Settings) Validate() error {
	day := func(d float64) bool { return d == 0 || d >= 1 && d <= 36500 && !math.IsNaN(d) }
	if !day(s.Days) {
		return errors.New("Days must be 0 (no limit) or at least 1")
	}
	if !day(s.QuietDays) {
		return errors.New("Days for video without motion must be 0 (off) or at least 1")
	}
	limits := s.Days > 0 || s.QuietDays > 0 || s.MaxSize > 0 || s.MinFree > 0
	for cam, d := range s.CameraDays {
		if d == 0 || !day(d) {
			return fmt.Errorf("Days for %s must be at least 1", cam)
		}
		limits = true
	}
	if s.MaxSize < 0 || s.MinFree < 0 {
		return errors.New("Sizes must not be negative")
	}
	if s.MaxSize > 0 && s.MaxSize < 1e9 {
		return errors.New("The maximum size must be at least 1 GB")
	}
	if s.Enabled && !limits {
		return errors.New("Set at least one limit to delete old video")
	}
	return nil
}

func (s Settings) apply(p Policy) Policy {
	p.RetentionConfig = config.RetentionConfig{Enabled: s.Enabled, Days: s.Days,
		MaxSize: config.ByteSize(s.MaxSize), MinFree: config.ByteSize(s.MinFree), QuietDays: s.QuietDays}
	p.CameraDays = s.CameraDays
	return p
}

func (a *Archive) effective(p Policy) Policy {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.settings != nil {
		return a.settings.apply(p)
	}
	return p
}

func (a *Archive) loadSettings(ctx context.Context, lib upload.Library, gen int) error {
	b, err := lib.LoadSettings(ctx)
	if err != nil {
		return err
	}
	var s *Settings
	if len(b) > 0 {
		s = &Settings{}
		if err := json.Unmarshal(b, s); err != nil {
			return err
		}
		if err := s.Validate(); err != nil {
			return err
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.gen == gen {
		a.settings, a.loaded = s, true
	}
	return nil
}

// ErrNotReady means the storage cannot be managed (yet).
var ErrNotReady = errors.New("the recordings are still being listed")

// ErrUnsupported means the storage can never be managed.
var ErrUnsupported = errors.New("this storage cannot list and delete recordings")

func (a *Archive) manage() (upload.Library, int, Policy, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	switch {
	case a.lib == nil:
		return nil, 0, Policy{}, ErrUnsupported
	case !a.ready || !a.loaded || a.policy == nil:
		return nil, 0, Policy{}, ErrNotReady
	}
	return a.lib, a.gen, a.policy(), nil
}

// Settings returns the choices in force, whether saved or configured.
func (a *Archive) Settings() (Settings, error) {
	_, _, p, err := a.manage()
	if err != nil {
		return Settings{}, err
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.settings != nil {
		return *a.settings, nil
	}
	s := Settings{Enabled: p.Enabled, Days: p.Days, MaxSize: int64(p.MaxSize), MinFree: int64(p.MinFree), QuietDays: p.QuietDays, CameraDays: map[string]float64{}}
	// Cameras that all have the same period read better as one.
	common, same := 0.0, len(p.CameraDays) > 0
	for _, d := range p.CameraDays {
		if d <= 0 || common != 0 && d != common {
			same = false
			break
		}
		common = d
	}
	if same {
		s.Days = common
		return s, nil
	}
	for cam, d := range p.CameraDays {
		if d > 0 && d != s.Days {
			s.CameraDays[cam] = d
		}
	}
	return s, nil
}

// Preview is what settings would delete right now.
type Preview struct {
	Recordings int            `json:"recordings"`
	Bytes      int64          `json:"bytes"`
	Cameras    map[string]int `json:"cameras"`
	Until      time.Time      `json:"until,omitzero"` // end of the newest one
}

// Preview works out the effect of s as if it were enabled.
func (a *Archive) Preview(s Settings) (Preview, error) {
	_, _, p, err := a.manage()
	if err != nil {
		return Preview{}, err
	}
	a.mu.RLock()
	total, used := a.total, a.used
	a.mu.RUnlock()
	out := Preview{Cameras: map[string]int{}}
	for _, v := range a.plan(time.Now(), s.apply(p), total, used) {
		out.Recordings++
		out.Bytes += v.entry.size
		out.Cameras[v.camera]++
		if end := time.UnixMilli(v.entry.end); end.After(out.Until) {
			out.Until = end
		}
	}
	return out, nil
}

// Save stores s. It applies from the next sweep, within five minutes.
func (a *Archive) Save(ctx context.Context, s Settings) error {
	if err := s.Validate(); err != nil {
		return err
	}
	lib, gen, _, err := a.manage()
	if err != nil {
		return err
	}
	b, err := json.Marshal(s)
	if err != nil {
		return err
	}
	if err := lib.SaveSettings(ctx, b); err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.gen == gen {
		a.settings = &s
	}
	a.log.Info("retention settings saved", "enabled", s.Enabled, "days", s.Days, "quiet_days", s.QuietDays,
		"max_size", config.FormatBytes(s.MaxSize), "min_free", config.FormatBytes(s.MinFree), "cameras", len(s.CameraDays))
	return nil
}
