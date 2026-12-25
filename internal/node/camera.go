package node

import (
	"cmp"
	"context"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/hwaccel"
	"aerie/internal/motion"
	"aerie/internal/redact"
	"aerie/internal/source"
	"aerie/internal/tsseg"
)

// stallTimeout restarts a source that connected but stopped sending.
var stallTimeout = 20 * time.Second

// camRunner keeps one camera streaming into its ring, reconnecting with
// backoff when the camera drops.
type camRunner struct {
	name   string
	cfg    config.CameraConfig
	cfgKey string
	ring   *buffer.Ring
	log    *slog.Logger
	ffmpeg string
	gpu    *hwaccel.GPU

	// Both nil unless sounds are detected: listen is given each source before
	// it runs, and deaf is called when the camera stops.
	listen func(source.Source)
	deaf   func()

	// Both nil when motion is not detected.
	motion   *motion.Tracker
	detector *motion.Detector

	cancel context.CancelFunc
	done   chan struct{}

	mu        sync.Mutex
	state     string
	lastError string
	restarts  int
	since     time.Time
	kind      string
	fps       float64
}

// CameraRuntime is reported by the API.
type CameraRuntime struct {
	State     string    `json:"state"`
	Source    string    `json:"source"`
	Since     time.Time `json:"since"`
	Restarts  int       `json:"restarts"`
	FPS       float64   `json:"fps"`
	LastError string    `json:"last_error,omitempty"`
}

func (r *camRunner) setState(s string, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.state != s {
		r.state = s
		r.since = time.Now()
	}
	if err != nil {
		r.lastError = redact.String(err.Error())
	}
}

func (r *camRunner) runtime() CameraRuntime {
	r.mu.Lock()
	defer r.mu.Unlock()
	return CameraRuntime{State: r.state, Source: r.kind, Since: r.since, Restarts: r.restarts, FPS: r.fps, LastError: r.lastError}
}

func (r *camRunner) setFPS(v float64) {
	r.mu.Lock()
	r.fps = v
	r.mu.Unlock()
}

func (r *camRunner) streaming() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.state == "streaming"
}

func (r *camRunner) start(parent context.Context) {
	ctx, cancel := context.WithCancel(parent)
	r.cancel = cancel
	r.done = make(chan struct{})
	r.setState("starting", nil)
	go func() {
		defer close(r.done)
		r.loop(ctx)
		if r.deaf != nil {
			r.deaf()
		}
	}()
}

func (r *camRunner) stop() {
	r.cancel()
	<-r.done
}

// watchWriter notes when data last arrived and flips the state to
// streaming on the first bytes.
type watchWriter struct {
	w     io.Writer
	last  atomic.Int64
	first func()
	once  sync.Once
}

func (w *watchWriter) Write(p []byte) (int, error) {
	w.last.Store(time.Now().UnixNano())
	w.once.Do(w.first)
	return w.w.Write(p)
}

func (r *camRunner) loop(ctx context.Context) {
	seg := tsseg.New(r.ring, r.cfg.Segment.Duration.D(), r.cfg.Segment.MaxDuration.D())
	backoff := time.Second
	// suspect is how the graphics card last failed to give video. The camera may
	// be to blame, so the CPU tries next, and only when that works is it the card.
	var suspect error
	for ctx.Err() == nil {
		var dev *hwaccel.Device
		if source.Transcodes(r.cfg) && suspect == nil {
			dev = r.gpu.Encoder(ctx, r.name)
		}
		src, err := source.New(r.name, r.cfg, r.ffmpeg, dev, r.log)
		if err != nil {
			r.setState("error", err)
			r.log.Error("camera misconfigured", "camera", r.name, "err", redact.String(err.Error()))
			<-ctx.Done()
			break
		}
		if r.listen != nil {
			r.listen(src)
		}
		r.mu.Lock()
		r.kind = src.Kind()
		r.mu.Unlock()
		r.setState("connecting", nil)

		sctx, cancel := context.WithCancel(ctx)
		var got atomic.Bool
		blame, release := suspect, func() {}
		ww := &watchWriter{w: seg, first: func() {
			got.Store(true)
			if blame != nil {
				r.gpu.Failed(r.name, blame)
			}
			if dev != nil {
				release = r.gpu.Using(r.name)
			}
			r.setState("streaming", nil)
			r.log.Info("camera streaming", "camera", r.name, "source", src.Kind())
		}}
		ww.last.Store(time.Now().UnixNano())
		go func() {
			t := time.NewTicker(time.Second)
			defer t.Stop()
			defer r.setFPS(0)
			const window = 5 // seconds that fps is averaged over
			var counts [window + 1]int64
			for i := range counts {
				counts[i] = seg.Frames()
			}
			for n := 1; ; n++ {
				select {
				case <-sctx.Done():
					return
				case <-t.C:
					copy(counts[:], counts[1:])
					counts[window] = seg.Frames()
					r.setFPS(float64(counts[window]-counts[0]) / float64(min(n, window)))
					if time.Since(time.Unix(0, ww.last.Load())) > stallTimeout {
						r.log.Warn("camera stalled; reconnecting", "camera", r.name)
						cancel()
						return
					}
				}
			}
		}()
		started := time.Now()
		analysed := make(chan struct{})
		go func() {
			defer close(analysed)
			if r.motion != nil {
				r.motion.Run(sctx, r.cfg.Motion, r.detector, r.ring, r.ffmpeg, started)
			}
		}()
		err = src.Run(sctx, ww)
		cancel()
		release()
		// Close the partial segment so it is uploaded, and start the next
		// connection on a fresh keyframe.
		r.ring.Close(time.Now())
		seg.Reset()
		<-analysed
		if ctx.Err() != nil {
			break
		}
		suspect = nil
		if dev != nil && (!got.Load() || time.Since(started) < 30*time.Second) {
			suspect = cmp.Or(err, io.EOF)
			if f, ok := src.(*source.FFmpeg); ok {
				suspect = f.Reason(suspect)
			}
		}
		r.mu.Lock()
		r.restarts++
		r.mu.Unlock()
		if err == nil {
			err = io.EOF
		}
		r.setState("error", err)
		if time.Since(started) > 30*time.Second {
			backoff = time.Second
		}
		r.log.Warn("camera disconnected", "camera", r.name, "err", redact.String(err.Error()), "retry_in", backoff)
		select {
		case <-ctx.Done():
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 30*time.Second)
	}
	r.setState("stopped", nil)
}
