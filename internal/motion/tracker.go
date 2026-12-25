package motion

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os/exec"
	"sort"
	"strings"
	"sync"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/hwaccel"
	"aerie/internal/live"
	"aerie/internal/redact"
)

const (
	// lag covers the time from recording a picture to having analysed it.
	lag = 2 * time.Second
	// remember is how long samples are kept, for recordings that are still
	// in memory.
	remember = time.Hour
)

// silence is how long the graphics card may go without giving a picture before
// it counts as stuck.
var silence = 30 * time.Second

// errChanged ends a decoder because another card, or none, is to be used.
var errChanged = errors.New("the graphics card setting changed")

type sample struct {
	at    int64 // Unix milliseconds
	boxes int
	fps   int // how many pictures a second were analysed then
}

type track struct {
	samples []sample
	fps     int
	running bool
	active  bool
	last    time.Time // of the latest motion
}

// Event says that motion began or ended.
type Event struct {
	Camera string
	Active bool
}

// Tracker remembers the motion of all cameras on this node.
type Tracker struct {
	log *slog.Logger
	gpu *hwaccel.GPU // nil: the CPU decodes

	mu   sync.Mutex
	cams map[string]*track
	subs map[chan Event]bool

	onFrame func(camera string, at time.Time, frame []byte, w, h int, boxes []Box)
}

// OnFrame sets a function called with every analysed picture and the boxes
// motion found in it, before they are counted. The frame is only valid during
// the call. Call it before the camera runs.
func (t *Tracker) OnFrame(f func(camera string, at time.Time, frame []byte, w, h int, boxes []Box)) {
	t.mu.Lock()
	t.onFrame = f
	t.mu.Unlock()
}

// UseGPU sets where video is decoded. Call it before a camera runs.
func (t *Tracker) UseGPU(g *hwaccel.GPU) { t.gpu = g }

// NewTracker returns an empty tracker.
func NewTracker(log *slog.Logger) *Tracker {
	return &Tracker{log: log, cams: map[string]*track{}, subs: map[chan Event]bool{}}
}

// Subscribe returns the changes from now on, until cancel is called. A
// subscriber that falls far behind misses some.
func (t *Tracker) Subscribe() (events <-chan Event, cancel func()) {
	ch := make(chan Event, 64)
	t.mu.Lock()
	t.subs[ch] = true
	t.mu.Unlock()
	return ch, func() {
		t.mu.Lock()
		delete(t.subs, ch)
		t.mu.Unlock()
	}
}

// Active tells whether something moves, or did until a moment ago.
func (t *Tracker) Active(camera string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	c := t.cams[camera]
	return c != nil && c.active
}

// FPS is how many pictures a second were analysed lately.
func (t *Tracker) FPS(camera string) float64 {
	const window = 10 * time.Second
	t.mu.Lock()
	defer t.mu.Unlock()
	c := t.cams[camera]
	if c == nil || !c.running {
		return 0
	}
	now := time.Now()
	l := c.between(now.Add(-window), now)
	if len(l) < 2 || now.Sub(time.UnixMilli(l[len(l)-1].at)) > 5*time.Second {
		return 0 // too few, or nothing lately
	}
	// The rate is what the pictures themselves show, so a just started camera
	// is not judged over the empty past and a lagging camera clock still counts.
	span := float64(l[len(l)-1].at-l[0].at) / 1000
	return float64(len(l)-1) / max(span, 1e-3)
}

// Lag is how long to wait after a recording ends before asking for its Count.
func (t *Tracker) Lag(camera string) time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	if c := t.cams[camera]; c != nil && c.running {
		return lag
	}
	return 0
}

func (c *track) between(from, to time.Time) []sample {
	f, e := from.UnixMilli(), to.UnixMilli()
	i := sort.Search(len(c.samples), func(i int) bool { return c.samples[i].at >= f })
	j := sort.Search(len(c.samples), func(i int) bool { return c.samples[i].at >= e })
	return c.samples[i:max(i, j)]
}

// Count adds up the areas that moved between two times. analysed is false
// when too little of it was looked at to say that nothing moved.
func (t *Tracker) Count(camera string, from, to time.Time) (motion int, analysed bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	c := t.cams[camera]
	if c == nil {
		return 0, false
	}
	l := c.between(from, to)
	covered := 0.0
	for _, s := range l {
		motion += s.boxes
		if s.fps > 0 {
			covered += 1 / float64(s.fps) // how much of the range this picture stands for
		}
	}
	// Enough was looked at when the pictures cover most of the range, whatever
	// rate they were taken at: the rate can change while samples stay.
	return motion, motion > 0 || covered >= 0.8*to.Sub(from).Seconds()
}

func (t *Tracker) add(camera string, at time.Time, boxes int, offDelay time.Duration) {
	t.mu.Lock()
	defer t.mu.Unlock()
	c := t.cams[camera]
	ms := at.UnixMilli()
	if n := len(c.samples); n > 0 {
		ms = max(ms, c.samples[n-1].at) // the clock may be set back
	}
	c.samples = append(c.samples, sample{ms, boxes, c.fps})
	old := ms - remember.Milliseconds()
	if i := sort.Search(len(c.samples), func(i int) bool { return c.samples[i].at >= old }); i > 1000 {
		c.samples = append([]sample(nil), c.samples[i:]...)
	}
	if boxes > 0 {
		c.last = at
		t.setLocked(camera, c, true)
	} else if c.active && at.Sub(c.last) > offDelay {
		t.setLocked(camera, c, false)
	}
}

func (t *Tracker) setLocked(camera string, c *track, active bool) {
	if c.active == active {
		return
	}
	c.active = active
	e := Event{camera, active}
	for ch := range t.subs {
		select {
		case ch <- e:
		default:
			// The subscriber is behind: give it the newest state rather than
			// losing it. An old one is dropped, so the last state always arrives.
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- e:
			default:
			}
		}
	}
}

// Run analyses a camera from the first recording that starts after since,
// until ctx ends.
func (t *Tracker) Run(ctx context.Context, cfg config.MotionConfig, d *Detector, ring *buffer.Ring, ffmpeg string, since time.Time) {
	camera := ring.Camera()
	t.mu.Lock()
	c := t.cams[camera]
	if c == nil {
		c = &track{}
		t.cams[camera] = c
	}
	c.fps, c.running = cfg.FPS, true
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		c.running = false
		t.setLocked(camera, c, false)
		t.mu.Unlock()
	}()
	backoff := time.Second
	for {
		// Starting with a new recording keeps the analysis in step with the
		// camera; older video would count for the wrong time.
		var cur buffer.Cursor
		var start time.Time
		for ok := false; !ok; {
			if c, at, found := ring.LiveStartAt(); found {
				cur, start, ok = c, at, !at.Before(since)
			}
			if !ok {
				select {
				case <-ctx.Done():
					return
				case <-time.After(100 * time.Millisecond):
				}
			}
		}
		began := time.Now()
		changed := t.gpu.Changed() // before Decoder, so no change is missed
		dev := t.gpu.Decoder(ctx, camera)
		select {
		case <-changed:
			continue // while the card was being tried, and the video moved on
		default:
		}
		err := t.decode(ctx, cfg, d, live.NewReaderAt(ctx, ring, cur), start, ffmpeg, camera, dev, changed)
		// Nothing is analysed until the retry starts, so motion ends now
		// instead of staying on through the backoff.
		t.mu.Lock()
		t.setLocked(camera, c, false)
		t.mu.Unlock()
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, errChanged) {
			continue
		}
		if failed := (gpuError{}); errors.As(err, &failed) {
			t.gpu.Failed(camera, failed.error)
			continue // at once, on the CPU
		}
		if time.Since(began) > time.Minute {
			backoff = time.Second
		}
		t.log.Warn("motion detection stopped; starting again", "camera", camera, "err", err, "retry_in", backoff)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, time.Minute)
		since = time.Now()
	}
}

// clock tells when a picture was recorded. They come at a fixed rate, so that
// follows from how many there were; when they arrive says less, as ffmpeg holds
// back the first seconds. The camera's clock drifts from ours, which shows as a
// growing delay.
type clock struct {
	next  time.Time
	step  time.Duration
	n     int
	least time.Duration // delay since the last check
}

func (c *clock) tick(now time.Time) time.Time {
	const usual, most, check = 300 * time.Millisecond, time.Second, 60
	at := c.next
	if at.After(now) {
		at = now
	}
	if d := now.Sub(at); c.n == 0 || d < c.least {
		c.least = d
	}
	if c.n++; c.n == check {
		if c.least > most {
			at = at.Add(c.least - usual)
		}
		c.n = 0
	}
	c.next = at.Add(c.step)
	return at
}

// gpuError is a failure of the graphics card, not of the camera's video.
type gpuError struct{ error }

// decodeArgs is ffmpeg's command line. A nil device is the CPU.
func decodeArgs(cfg config.MotionConfig, dev *hwaccel.Device) []string {
	args := append([]string{"-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1"}, dev.DecodeArgs()...)
	return append(args, "-analyzeduration", "1000000", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", fmt.Sprintf("fps=%d,%sscale=%d:%d", cfg.FPS, dev.Download(), cfg.Width, cfg.Height),
		"-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1")
}

// decode runs ffmpeg, which reads and writes pipes only.
func (t *Tracker) decode(ctx context.Context, cfg config.MotionConfig, d *Detector, video io.Reader, start time.Time, ffmpeg, camera string,
	dev *hwaccel.Device, changed <-chan struct{}) error {
	ctx, stop := context.WithCancelCause(ctx)
	cancel := func() { stop(nil) }
	defer cancel()
	go func() {
		for {
			select {
			case <-changed:
			case <-ctx.Done():
				return
			}
			changed = t.gpu.Changed()
			if !t.gpu.Decoder(ctx, camera).Same(dev) {
				stop(errChanged)
				return
			}
		}
	}()
	cmd := exec.CommandContext(ctx, ffmpeg, decodeArgs(cfg, dev)...)
	var complaints tail
	var first hwaccel.Complaint
	cmd.Stdin, cmd.Stderr, cmd.WaitDelay = video, &complaints, time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if dev != nil {
		cmd.Stderr = io.MultiWriter(&complaints, &first)
	}
	if err := cmd.Start(); err != nil {
		if ctx.Err() != nil {
			return context.Cause(ctx)
		}
		return err
	}
	alive := func() {}
	if dev != nil {
		stuck := time.AfterFunc(silence, func() {
			stop(gpuError{fmt.Errorf("no picture for %v", silence)})
		})
		defer stuck.Stop()
		used := sync.OnceValue(func() func() { return t.gpu.Using(camera) })
		defer func() { used()() }()
		alive = func() { stuck.Reset(silence); used() }
	}
	luma := cfg.Width * cfg.Height
	frame := make([]byte, luma*3/2)
	clock := &clock{next: start, step: time.Second / time.Duration(cfg.FPS)}
	for {
		if _, err = io.ReadFull(out, frame); err != nil {
			break
		}
		alive()
		at := clock.tick(time.Now())
		boxes := d.DetectMotion(frame[:luma])
		t.add(camera, at, len(boxes), cfg.OffDelay.D())
		t.mu.Lock()
		hook := t.onFrame
		t.mu.Unlock()
		if hook != nil {
			hook(camera, at, frame, cfg.Width, cfg.Height, boxes)
		}
	}
	if dev != nil && ctx.Err() == nil {
		// ffmpeg closed its output, so it is ending: whether it failed tells
		// the card's fault from the end of the video.
		if werr := cmd.Wait(); cmd.ProcessState != nil && cmd.ProcessState.ExitCode() != 0 && ctx.Err() == nil {
			return gpuError{first.Explain(werr)}
		}
	}
	cause := context.Cause(ctx)
	cancel()
	cmd.Wait()
	if failed := (gpuError{}); errors.Is(cause, errChanged) || errors.As(cause, &failed) {
		return cause
	}
	if s := complaints.String(); s != "" {
		return fmt.Errorf("%w: %s", err, redact.String(s))
	}
	return err
}

// tail keeps the last line or so of what ffmpeg reports.
type tail struct {
	mu sync.Mutex
	b  []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.b = append(t.b, p...); len(t.b) > 300 {
		t.b = bytes.Clone(t.b[len(t.b)-300:])
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(strings.ToValidUTF8(string(t.b), ""))
}
