// Package memory decides how much RAM the video buffer may use and keeps that
// figure in step with what the system has free.
package memory

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"

	"aerie/internal/config"
	"aerie/internal/sysmem"
)

// Governor computes the buffer budget.
type Governor struct {
	cfg   config.MemoryConfig
	read  sysmem.Reader
	usage func() int64
	log   *slog.Logger

	budget    atomic.Int64
	pressure  atomic.Bool
	setLimit  bool
	mu        sync.Mutex
	last      sysmem.Info
	listeners []func(int64)
}

// Stats is reported by the API.
type Stats struct {
	Budget        int64  `json:"budget"`
	Used          int64  `json:"used"`
	Min           int64  `json:"min"`
	Max           int64  `json:"max"`
	SystemTotal   uint64 `json:"system_total"`
	SystemAvail   uint64 `json:"system_available"`
	Source        string `json:"source"`
	Pressure      bool   `json:"pressure"`
	GoHeapInUse   uint64 `json:"go_heap_in_use"`
	GoMemoryLimit int64  `json:"go_memory_limit"`
}

// New makes a governor. usage returns the bytes currently buffered.
func New(cfg config.MemoryConfig, usage func() int64, log *slog.Logger) *Governor {
	g := &Governor{cfg: cfg, read: sysmem.Read, usage: usage, log: log}
	// Respect an explicit GOMEMLIMIT from the user.
	g.setLimit = os.Getenv("GOMEMLIMIT") == ""
	g.Recompute()
	return g
}

// SetReader replaces the system memory source (tests).
func (g *Governor) SetReader(r sysmem.Reader) { g.read = r }

// SetConfig changes the limits while running.
func (g *Governor) SetConfig(cfg config.MemoryConfig) {
	g.mu.Lock()
	g.cfg = cfg
	g.mu.Unlock()
	g.Recompute()
}

// Config returns the limits in force.
func (g *Governor) Config() config.MemoryConfig {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.cfg
}

// CheckMin reports an error when the system cannot provide the configured
// minimum at all.
func (g *Governor) CheckMin() error {
	cfg, info := g.Config(), g.read()
	if !info.Known {
		return nil
	}
	headroom := int64(info.Available) + g.usage() - int64(cfg.Reserve)
	if headroom < int64(cfg.Min) {
		return fmt.Errorf("memory.min is %s but only %s is available after the %s reserve",
			config.FormatBytes(int64(cfg.Min)), config.FormatBytes(max(headroom, 0)), config.FormatBytes(int64(cfg.Reserve)))
	}
	return nil
}

// Budget returns the current budget in bytes.
func (g *Governor) Budget() int64 { return g.budget.Load() }

// OnChange registers fn to be called with the new budget when it changes.
func (g *Governor) OnChange(fn func(int64)) {
	g.mu.Lock()
	g.listeners = append(g.listeners, fn)
	g.mu.Unlock()
}

// Compute is the budget formula, exposed for tests.
func Compute(cfg config.MemoryConfig, info sysmem.Info, used int64) (budget int64, pressure bool) {
	minB, maxB := int64(cfg.Min), int64(cfg.Max)
	if !info.Known {
		if maxB > 0 {
			return maxB, false
		}
		return minB, false
	}
	headroom := int64(info.Available) + used - int64(cfg.Reserve)
	if headroom < 0 {
		headroom = 0
	}
	budget = int64(float64(headroom) * cfg.MaxPercent / 100)
	if maxB > 0 && budget > maxB {
		budget = maxB
	}
	if budget < minB {
		// The user's floor wins; flag it so the node sheds cameras to peers.
		return minB, true
	}
	return budget, false
}

// Recompute refreshes the budget from the system and returns it.
func (g *Governor) Recompute() int64 {
	info := g.read()
	b, pressure := Compute(g.Config(), info, g.usage())
	g.mu.Lock()
	g.last = info
	prev := g.budget.Swap(b)
	listeners := append([]func(int64){}, g.listeners...)
	g.mu.Unlock()
	if pressure != g.pressure.Swap(pressure) && g.log != nil {
		if pressure {
			g.log.Warn("memory pressure: running at the configured minimum", "budget", config.FormatBytes(b), "available", config.FormatBytes(int64(info.Available)))
		} else {
			g.log.Info("memory pressure cleared", "budget", config.FormatBytes(b))
		}
	}
	if prev != b {
		if g.setLimit {
			// Let the Go GC know about the budget so the heap does not balloon
			// past it: buffered video plus headroom for everything else.
			debug.SetMemoryLimit(b + b/4 + 64<<20)
		}
		for _, fn := range listeners {
			fn(b)
		}
	}
	return b
}

// Run recomputes the budget until ctx ends.
func (g *Governor) Run(ctx context.Context) {
	t := time.NewTicker(g.Config().PollInterval.D())
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			g.Recompute()
		}
	}
}

// Pressure reports whether the system is short of memory.
func (g *Governor) Pressure() bool { return g.pressure.Load() }

// Stats returns a snapshot.
func (g *Governor) Stats() Stats {
	g.mu.Lock()
	info, cfg := g.last, g.cfg
	g.mu.Unlock()
	var ms runtimeMem
	ms.read()
	return Stats{
		Budget:        g.Budget(),
		Used:          g.usage(),
		Min:           int64(cfg.Min),
		Max:           int64(cfg.Max),
		SystemTotal:   info.Total,
		SystemAvail:   info.Available,
		Source:        info.Source,
		Pressure:      g.Pressure(),
		GoHeapInUse:   ms.heapInUse,
		GoMemoryLimit: debug.SetMemoryLimit(-1),
	}
}
