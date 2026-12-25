package hwaccel

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	// cooldown is how long a camera stays on the CPU after the card failed it.
	// It then tries the card again when its analysis next starts, so a camera
	// that works is never stopped for it.
	cooldown = 10 * time.Minute
	// patience is the longest a camera waits for the first probe.
	patience = 30 * time.Second
)

// GPU decides which cameras use a graphics card. There is a choice for all
// cameras, and each can have its own. A nil GPU is always off.
type GPU struct {
	ffmpeg   string
	log      *slog.Logger
	dev, sys string // where render nodes and their vendors are listed

	setting sync.Mutex // one change at a time

	mu      sync.Mutex
	mode    string            // for cameras without a choice of their own
	own     map[string]string // the choices of single cameras
	found   map[string]Choice // what came of trying each choice in use
	ready   chan struct{}
	isReady bool
	changed chan struct{}
	using   map[string]int
	failed  map[string]failure
}

// Choice is what came of trying a mode.
type Choice struct {
	device *Device // nil while the CPU is used
	// Device is what ffmpeg uses, "CPU" when that is no card.
	Device string `json:"device"`
	Active bool   `json:"active"`
	// Reason says why no card is used though one was asked for.
	Reason string `json:"reason,omitempty"`
	// Encodes tells whether the card also makes H.264, and EncodeReason why not.
	Encodes      bool   `json:"encodes"`
	EncodeReason string `json:"encode_reason,omitempty"`
}

type failure struct {
	reason string
	until  time.Time
}

// New returns a GPU that is off until Set is called.
func New(ffmpeg string, log *slog.Logger) *GPU {
	return &GPU{ffmpeg: ffmpeg, log: log, dev: "/dev/dri", sys: "/sys/class/drm", mode: Off,
		own: map[string]string{}, found: map[string]Choice{}, ready: make(chan struct{}), changed: make(chan struct{}), using: map[string]int{}, failed: map[string]failure{}}
}

// Set makes the choice for all cameras that have none of their own, and tries
// the cards in use again.
func (g *GPU) Set(ctx context.Context, mode string) { g.SetAll(ctx, mode, nil) }

// SetAll is Set together with the choices of single cameras, by name; nil keeps
// those. Trying a card takes a few seconds. What was in use stays so until the
// answer is known, and Changed tells of it.
func (g *GPU) SetAll(ctx context.Context, mode string, own map[string]string) {
	g.setting.Lock()
	defer g.setting.Unlock()
	if mode == "" {
		mode = Off
	}
	g.mu.Lock()
	if own == nil {
		own = g.own
	}
	if !g.isReady {
		g.mode = mode // so that Status tells what is being tried
	}
	g.mu.Unlock()
	g.apply(ctx, mode, own, true)
}

// SetCameras changes the choices of single cameras. Only cards that were not in
// use before are tried, and other cameras go on undisturbed.
func (g *GPU) SetCameras(ctx context.Context, own map[string]string) {
	g.setting.Lock()
	defer g.setting.Unlock()
	g.mu.Lock()
	mode, same := g.mode, maps.Equal(g.own, own)
	g.mu.Unlock()
	if !same {
		g.apply(ctx, mode, own, false)
	}
}

// apply is called with g.setting held.
func (g *GPU) apply(ctx context.Context, mode string, own map[string]string, again bool) {
	g.mu.Lock()
	was := g.found
	g.mu.Unlock()
	found := map[string]Choice{}
	for _, m := range append(slices.Sorted(maps.Values(own)), mode) {
		if _, done := found[m]; done || m == "" || m == Off {
			continue
		}
		if c, known := was[m]; known && !again {
			found[m] = c
		} else {
			found[m] = g.try(ctx, m)
		}
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	for camera := range g.failed {
		if again || g.own[camera] != own[camera] {
			delete(g.failed, camera)
		}
	}
	idle := func(l map[string]Choice) bool {
		for _, c := range l {
			if c.Active {
				return false
			}
		}
		return true
	}
	same := g.isReady && idle(was) && idle(found)
	g.mode, g.own, g.found = mode, maps.Clone(own), found
	if !g.isReady {
		g.isReady = true
		close(g.ready)
	}
	if !same {
		close(g.changed)
		g.changed = make(chan struct{})
	}
}

// try looks for a card that works.
func (g *GPU) try(ctx context.Context, mode string) Choice {
	device, reason := g.find(ctx, mode)
	c := Choice{device: device, Device: device.String(), Active: device != nil, Reason: reason}
	if device == nil {
		g.log.Warn("the graphics card cannot be used, so ffmpeg uses the CPU", "gpu", mode, "reason", reason)
		return c
	}
	err := probeEncode(ctx, g.ffmpeg, device)
	if c.Encodes = err == nil; !c.Encodes {
		c.EncodeReason = err.Error()
	}
	g.log.Info("ffmpeg uses the graphics card", "device", c.Device, "encodes", c.Encodes)
	return c
}

// find returns the first card that works, or why there is none.
func (g *GPU) find(ctx context.Context, mode string) (*Device, string) {
	list := candidates(mode, g.dev, g.sys)
	if len(list) == 0 {
		return nil, "no " + (&Device{Vendor: mode}).vendorName() + " graphics card was found in " + g.dev
	}
	var reasons []string
	for _, d := range list {
		err := probeDecode(ctx, g.ffmpeg, d)
		if err == nil {
			return d, ""
		}
		reasons = append(reasons, d.String()+": "+err.Error())
	}
	if mode == Auto && len(list) == 1 {
		reasons = append(reasons, "no AMD or Intel graphics card was found in "+g.dev)
	}
	return nil, strings.Join(reasons, "; ")
}

func (d *Device) vendorName() string { name, _, _ := strings.Cut(d.String(), " "); return name }

// Decoder returns the card that a camera's video is to be decoded on, or nil
// for the CPU. It waits for the first probe.
func (g *GPU) Decoder(ctx context.Context, camera string) *Device { return g.pick(ctx, camera, false) }

// Encoder is Decoder for making H.264.
func (g *GPU) Encoder(ctx context.Context, camera string) *Device { return g.pick(ctx, camera, true) }

func (g *GPU) pick(ctx context.Context, camera string, encode bool) *Device {
	if g == nil {
		return nil
	}
	wait := time.NewTimer(patience)
	defer wait.Stop()
	select {
	case <-g.ready:
	case <-ctx.Done():
		return nil
	case <-wait.C:
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	choice := g.found[cmp.Or(g.own[camera], g.mode)]
	if encode && !choice.Encodes || time.Now().Before(g.failed[camera].until) {
		return nil
	}
	return choice.device
}

// Changed is closed when some camera may have to use another card, or none. Ask
// Decoder whether it is this one.
func (g *GPU) Changed() <-chan struct{} {
	if g == nil {
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.changed
}

// Failed puts a camera on the CPU for a while.
func (g *GPU) Failed(camera string, err error) {
	if g == nil {
		return
	}
	if err == nil {
		err = errors.New("it stopped without saying why")
	}
	g.mu.Lock()
	g.failed[camera] = failure{err.Error(), time.Now().Add(cooldown)}
	g.mu.Unlock()
	g.log.Warn("the graphics card failed, so this camera uses the CPU", "camera", camera, "reason", err)
}

// Using notes that a camera's video is on the card, until done is called.
func (g *GPU) Using(camera string) (done func()) {
	if g == nil {
		return func() {}
	}
	add := func(n int) {
		g.mu.Lock()
		defer g.mu.Unlock()
		if g.using[camera] += n; g.using[camera] == 0 {
			delete(g.using, camera)
		}
	}
	add(1)
	return sync.OnceFunc(func() { add(-1) })
}

// Status is what the UI shows.
type Status struct {
	// Mode is the choice for all cameras, and Choice what came of it.
	Mode     string `json:"mode"`
	Checking bool   `json:"checking"`
	Choice
	// Own are the choices of single cameras, and Choices what came of every
	// mode in use.
	Own     map[string]string `json:"own"`
	Choices map[string]Choice `json:"choices"`
	// Cameras are those on the card now, and Fallbacks those it failed.
	Cameras   []string   `json:"cameras"`
	Fallbacks []Fallback `json:"fallbacks"`
}

// Fallback is a camera that uses the CPU because the card failed.
type Fallback struct {
	Camera string `json:"camera"`
	Reason string `json:"reason"`
}

// Status returns a snapshot.
func (g *GPU) Status() Status {
	g.mu.Lock()
	defer g.mu.Unlock()
	s := Status{Mode: g.mode, Checking: !g.isReady, Choice: g.found[g.mode], Own: map[string]string{}, Choices: maps.Clone(g.found),
		Cameras: []string{}, Fallbacks: []Fallback{}}
	s.Device = s.device.String()
	for camera, mode := range g.own {
		if mode != "" {
			s.Own[camera] = mode
		}
	}
	for camera := range g.using {
		s.Cameras = append(s.Cameras, camera)
	}
	slices.Sort(s.Cameras)
	for camera, f := range g.failed {
		if g.using[camera] == 0 {
			s.Fallbacks = append(s.Fallbacks, Fallback{camera, f.reason})
		}
	}
	slices.SortFunc(s.Fallbacks, func(a, b Fallback) int { return strings.Compare(a.Camera, b.Camera) })
	return s
}
