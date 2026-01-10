package node

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/upload"
)

// BadSetting is a choice that cannot be used, explained for the user.
type BadSetting struct{ msg string }

func (e BadSetting) Error() string { return e.msg }

func bad(format string, args ...any) error { return BadSetting{fmt.Sprintf(format, args...)} }

// Disk is a folder that may be chosen for recordings.
type Disk struct {
	Path  string `json:"path"`
	Total int64  `json:"total"`
	Free  int64  `json:"free"`
	Error string `json:"error,omitempty"`
}

// Disks lists the folders allowed by node.disks.
func (n *Node) Disks() []Disk {
	out := []Disk{}
	for _, p := range n.cfg.Node.Disks {
		d := Disk{Path: p}
		if i, err := os.Stat(p); err != nil || !i.IsDir() {
			d.Error = "not available"
		} else if d.Total, d.Free, err = upload.DiskSpace(p); err != nil {
			d.Error = "its size cannot be read"
		}
		out = append(out, d)
	}
	return out
}

// Memory returns the limits in force.
func (n *Node) Memory() config.MemoryConfig { return n.gov.Config() }

// Persistent tells whether settings survive a restart.
func (n *Node) Persistent() bool { return n.cfg.Node.SettingsFile != "" }

// SetStorage switches to another storage, after trying it. Secrets left empty
// keep their value.
func (n *Node) SetStorage(ctx context.Context, st config.StorageConfig) error {
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	cur := n.Pool()
	// A stored secret must not be sent to a server it was not entered for.
	was := cur.Storage
	if st.S3.Endpoint != was.S3.Endpoint && (st.S3.AccessKey == "" || st.S3.SecretKey == "") && st.Type == "s3" ||
		st.WebDAV.URL != was.WebDAV.URL && st.WebDAV.Password == "" && was.WebDAV.Password != "" && st.Type == "webdav" {
		return bad("Enter the keys or password again: the address has changed.")
	}
	st.FillSecrets(was)
	st.FillSecrets(n.base)
	st.Concurrency, st.Timeout, st.MaxBackoff = was.Concurrency, was.Timeout, was.MaxBackoff
	st.Retention = was.Retention
	st.MinFileSize, st.MaxFileWait = was.MinFileSize, was.MaxFileWait
	if !st.CanManage() {
		st.Retention.Enabled = false
	}
	if st.Type == "disk" {
		if n.mesh != nil {
			return bad("A local disk cannot be used in a mesh, as the other nodes could not write to it.")
		}
		if !slices.Contains(n.cfg.Node.Disks, st.Disk.Path) {
			return bad("That folder is not one of the disks allowed by node.disks.")
		}
		id, err := upload.PrepareDisk(st.Disk.Path)
		if err != nil {
			return bad("That disk cannot be written to: %v", err)
		}
		st.Disk.ID = id
	}
	p := *cur
	p.Storage = st
	p.Version = cur.Version + 1
	if err := p.Validate(); err != nil {
		return bad("%v", err)
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err := upload.Check(ctx, st); err != nil {
		return bad("The storage did not work: %v", err)
	}
	if err := n.UpdatePool(&p); err != nil {
		return err
	}
	st.DropSecrets(n.base)
	s := n.saved
	s.Storage, s.PoolVersion = &st, p.Version
	return n.save(s)
}

// SetMemory changes how much memory video may use.
func (n *Node) SetMemory(m config.MemorySettings) error {
	const mib = 1 << 20
	switch {
	case m.Min < 32*mib:
		return bad("The guaranteed memory must be at least 32 MB.")
	case m.Max != 0 && m.Max < m.Min:
		return bad("The most memory must not be less than the guaranteed memory.")
	case !(m.MaxPercent >= 1 && m.MaxPercent <= 95):
		return bad("The share of free memory must be 1 to 95 percent.")
	case m.Chunk < 4<<10 || m.Chunk > 4*mib:
		return bad("The chunk size must be 4 KB to 4 MB.")
	}
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	c := n.gov.Config()
	c.Min, c.Max, c.MaxPercent, c.Chunk = m.Min, m.Max, m.MaxPercent, m.Chunk
	n.gov.SetConfig(c)
	buffer.SetChunkSize(int(m.Chunk))
	s := n.saved
	s.Memory = &m
	return n.save(s)
}

// SetRecording changes how all cameras are cut and held. They reconnect.
func (n *Node) SetRecording(r config.RecordingSetting) error {
	if d := r.Segment.D(); d < 2*time.Second || d > time.Minute {
		return bad("Recordings must be 2 to 60 seconds long, so that live view stays quick. For larger files, set the smallest file to upload under Storage.")
	}
	if d := r.HotWindow.D(); d < 5*time.Second || d > 24*time.Hour {
		return bad("Video must stay in memory for 5 seconds to 24 hours.")
	}
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	cur := n.Pool()
	p := *cur
	p.Cameras = maps.Clone(cur.Cameras)
	r.Apply(&p)
	// The length set for all cameras replaces those set for single ones.
	single := maps.Clone(n.saved.Cameras)
	for name, c := range single {
		c.HotWindow = 0
		single[name] = c
	}
	config.ApplyCameras(single, &p)
	p.Version = cur.Version + 1
	if err := n.UpdatePool(&p); err != nil {
		return err
	}
	s := n.saved
	s.Recording, s.Cameras, s.PoolVersion = &r, single, p.Version
	return n.save(s)
}

// SetFiles changes how large uploaded files are.
func (n *Node) SetFiles(f config.FileSetting) error {
	if f.MinSize < 0 || f.MinSize > 32<<20 {
		return bad("The smallest file must be at most 32 MB.")
	}
	if err := config.ValidFiles(f.MinSize, f.MaxWait); err != nil {
		return bad("The longest wait must be 30 seconds to 10 minutes.")
	}
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	cur := n.Pool()
	// Video that waits to fill a file is held in memory.
	if need, budget := int64(f.MinSize)*int64(len(cur.Cameras)), n.gov.Budget(); need > budget/2 {
		return bad("%d cameras would hold up to %s while their files fill, more than half of the %s for video. Choose a smaller size or allow more memory.",
			len(cur.Cameras), config.FormatBytes(need), config.FormatBytes(budget))
	}
	for name, c := range cur.Cameras {
		if m := c.Buffer.MaxPending; m > 0 && m < 2*f.MinSize {
			return bad("%s may hold only %s while waiting to upload. That must be at least twice the file size.", name, config.FormatBytes(int64(m)))
		}
	}
	p := *cur
	p.Storage.MinFileSize, p.Storage.MaxFileWait = f.MinSize, f.MaxWait
	p.Version = cur.Version + 1
	if err := n.UpdatePool(&p); err != nil {
		return err
	}
	s := n.saved
	s.Files, s.PoolVersion = &f, p.Version
	return n.save(s)
}

// SetCameras sets the memory of single cameras. Those that change reconnect.
func (n *Node) SetCameras(set map[string]config.CameraSetting) error {
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	cur := n.Pool()
	smallest := max(2*cur.Storage.MinFileSize, 8<<20)
	for name, c := range set {
		if _, ok := cur.Cameras[name]; !ok {
			return bad("There is no camera %q.", name)
		}
		if d := c.HotWindow.D(); d < 5*time.Second || d > 24*time.Hour {
			return bad("%s: video must stay in memory for 5 seconds to 24 hours.", name)
		}
		if c.MaxPending != 0 && c.MaxPending < smallest {
			return bad("%s: the limit while waiting to upload must be empty or at least %s.", name, config.FormatBytes(int64(smallest)))
		}
	}
	p := *cur
	p.Cameras = maps.Clone(cur.Cameras)
	config.ApplyCameras(set, &p)
	p.Version = cur.Version + 1
	if err := n.UpdatePool(&p); err != nil {
		return err
	}
	all := maps.Clone(n.saved.Cameras)
	if all == nil {
		all = map[string]config.CameraSetting{}
	}
	maps.Copy(all, set)
	s := n.saved
	s.Cameras, s.PoolVersion = all, p.Version
	return n.save(s)
}

// ErrNotSaved means a setting works now but is lost at the next restart.
var ErrNotSaved = errors.New("the setting is in use but could not be saved")

func (n *Node) save(s config.Settings) error {
	n.saved = s
	if n.cfg.Node.SettingsFile == "" {
		return nil
	}
	if err := s.Write(n.cfg.Node.SettingsFile); err != nil {
		return fmt.Errorf("%w: %v", ErrNotSaved, err)
	}
	return nil
}
