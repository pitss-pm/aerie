package hwaccel

import (
	"context"
	"errors"
	"log/slog"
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

// GPU decides which cameras use the graphics card. A nil GPU is always off.
type GPU struct {
	ffmpeg   string
	log      *slog.Logger
	dev, sys string // where render nodes and their vendors are listed

	setting sync.Mutex // one Set at a time

	mu       sync.Mutex
	mode     string
	device   *Device // nil while the CPU is used
	encodes  bool
	reason   string // why the CPU is used though a card was asked for
	noEncode string // why the card does not encode
	ready    chan struct{}
	isReady  bool
	changed  chan struct{}
	using    map[string]int
	failed   map[string]failure
}

type failure struct {
	reason string
	until  time.Time
}

// New returns a GPU that is off until Set is called.
func New(ffmpeg string, log *slog.Logger) *GPU {
	return &GPU{ffmpeg: ffmpeg, log: log, dev: "/dev/dri", sys: "/sys/class/drm", mode: Off,
		ready: make(chan struct{}), changed: make(chan struct{}), using: map[string]int{}, failed: map[string]failure{}}
}

// Set chooses the card and tries it, which takes a few seconds. Those using
// the old one are told through Changed once the answer is known. Setting the
// same mode again tries again.
func (g *GPU) Set(ctx context.Context, mode string) {
	if mode == "" {
		mode = Off
	}
	g.setting.Lock()
	defer g.setting.Unlock()
	g.mu.Lock()
	g.mode = mode
	g.mu.Unlock()
	var device *Device
	var encodes bool
	var reason, noEncode string
	if mode != Off {
		device, reason = g.find(ctx, mode)
	}
	if device != nil {
		err := probeEncode(ctx, g.ffmpeg, device)
		if encodes = err == nil; !encodes {
			noEncode = err.Error()
		}
		g.log.Info("ffmpeg uses the graphics card", "device", device.String(), "encodes", encodes)
	} else if mode != Off {
		g.log.Warn("the graphics card cannot be used, so ffmpeg uses the CPU", "gpu", mode, "reason", reason)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	same := g.isReady && g.device == nil && device == nil
	g.device, g.encodes, g.reason, g.noEncode = device, encodes, reason, noEncode
	g.failed = map[string]failure{}
	if !g.isReady {
		g.isReady = true
		close(g.ready)
	}
	if !same {
		close(g.changed)
		g.changed = make(chan struct{})
	}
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
	if encode && !g.encodes || time.Now().Before(g.failed[camera].until) {
		return nil
	}
	return g.device
}

// Changed is closed when another card, or none, is to be used.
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
	Mode     string `json:"mode"`
	Checking bool   `json:"checking"`
	// Device is what ffmpeg uses, "CPU" when that is no card.
	Device string `json:"device"`
	Active bool   `json:"active"`
	// Reason says why no card is used though one was asked for.
	Reason string `json:"reason,omitempty"`
	// Encodes tells whether the card also makes H.264, and EncodeReason why not.
	Encodes      bool   `json:"encodes"`
	EncodeReason string `json:"encode_reason,omitempty"`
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
	s := Status{Mode: g.mode, Checking: !g.isReady, Device: g.device.String(), Active: g.device != nil, Reason: g.reason,
		Encodes: g.encodes, EncodeReason: g.noEncode, Cameras: []string{}, Fallbacks: []Fallback{}}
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
