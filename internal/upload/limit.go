package upload

import (
	"context"
	"io"
	"sync"
	"time"
)

// maxRead is the most a limited upload takes from memory at once.
const maxRead = 32 << 10

// limiter shares one upload speed between all uploads. Each read books the
// time its bytes take and waits for it, so the total stays under the rate
// however many uploads there are.
type limiter struct {
	mu   sync.Mutex
	rate int64 // bytes a second, 0 = no limit
	next time.Time
}

func (l *limiter) set(rate int64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if rate != l.rate {
		// Time booked at the old speed is forgotten.
		l.rate, l.next = rate, time.Time{}
	}
}

// chunk is how much to read at once: at most a tenth of a second's worth.
func (l *limiter) chunk() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.rate <= 0 {
		return 0
	}
	return int(max(1, min(l.rate/10, maxRead)))
}

// wait holds back n bytes until they may be sent.
func (l *limiter) wait(ctx context.Context, n int) error {
	l.mu.Lock()
	if l.rate <= 0 {
		l.mu.Unlock()
		return nil
	}
	if now := time.Now(); l.next.Before(now) {
		l.next = now
	}
	l.next = l.next.Add(time.Duration(float64(n) / float64(l.rate) * float64(time.Second)))
	d := time.Until(l.next)
	l.mu.Unlock()
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// limitedReader reads no faster than the limiter allows.
type limitedReader struct {
	ctx context.Context
	r   io.Reader
	l   *limiter
}

func (r *limitedReader) Read(b []byte) (int, error) {
	if c := r.l.chunk(); c > 0 && len(b) > c {
		b = b[:c]
	}
	n, err := r.r.Read(b)
	if n > 0 {
		if werr := r.l.wait(r.ctx, n); werr != nil {
			return 0, werr
		}
	}
	return n, err
}
