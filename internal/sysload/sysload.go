// Package sysload measures how busy this machine is: processor, network and
// disks. It reads /proc and the cgroup filesystem only. Systems that hide
// those (macOS, Android apps) report what they can and leave the rest unknown.
package sysload

import (
	"context"
	"runtime"
	"sync"
	"time"
)

// Unknown marks a figure the system does not give.
const Unknown = -1

// Load is the latest measurement. Rates are in bytes per second.
type Load struct {
	Cores int `json:"cores"`
	// CPU is the whole machine's use and Own Aerie's share of it, in percent
	// of all cores.
	CPU float64 `json:"cpu"`
	Own float64 `json:"own"`
	// Network traffic of the machine's real interfaces.
	NetIn  float64 `json:"net_in"`
	NetOut float64 `json:"net_out"`
	// Disk traffic of the whole machine. Aerie itself keeps video off disks.
	DiskRead  float64 `json:"disk_read"`
	DiskWrite float64 `json:"disk_write"`
}

// counters only ever grow; -1 is unknown.
type counters struct {
	at                  time.Time
	busy, total         float64 // processor time of the machine, any unit
	own                 float64 // seconds
	netIn, netOut       float64
	diskRead, diskWrite float64
}

// Sampler measures in the background.
type Sampler struct {
	mu   sync.Mutex
	load Load
}

// New returns a sampler that knows nothing yet.
func New() *Sampler {
	return &Sampler{load: Load{Cores: runtime.NumCPU(), CPU: Unknown, Own: Unknown, NetIn: Unknown, NetOut: Unknown, DiskRead: Unknown, DiskWrite: Unknown}}
}

// Load returns the latest measurement.
func (s *Sampler) Load() Load {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.load
}

// Run measures until ctx ends.
func (s *Sampler) Run(ctx context.Context) {
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	last := read()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		now := read()
		l := between(last, now, runtime.NumCPU())
		last = now
		s.mu.Lock()
		s.load = l
		s.mu.Unlock()
	}
}

func between(a, b counters, cores int) Load {
	secs := b.at.Sub(a.at).Seconds()
	rate := func(x, y float64) float64 {
		// Counters start over when an interface comes back.
		if x < 0 || y < x || secs <= 0 {
			return Unknown
		}
		return (y - x) / secs
	}
	percent := func(v float64) float64 { return min(max(v, 0), 100) }
	l := Load{Cores: cores, CPU: Unknown, Own: Unknown,
		NetIn: rate(a.netIn, b.netIn), NetOut: rate(a.netOut, b.netOut),
		DiskRead: rate(a.diskRead, b.diskRead), DiskWrite: rate(a.diskWrite, b.diskWrite)}
	if a.total >= 0 && b.total > a.total {
		l.CPU = percent((b.busy - a.busy) / (b.total - a.total) * 100)
	}
	if v := rate(a.own, b.own); v >= 0 {
		l.Own = percent(v / float64(cores) * 100)
	}
	return l
}
