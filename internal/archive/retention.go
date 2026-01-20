package archive

import (
	"context"
	"sort"
	"sync"
	"time"

	"aerie/internal/config"
	"aerie/internal/upload"
)

const (
	// keepAlways protects the newest video from size limits, so that a
	// full account cannot make Aerie delete what it just recorded.
	keepAlways = time.Hour
	// settle is how long to wait after deleting for space before trusting
	// the quota again: accounts report freed space late.
	settle = 30 * time.Minute

	deleteWorkers = 4
)

type victim struct {
	camera string
	entry  entry
}

// quietAt is true for a recording without motion, unless the one before or
// after it has some: the seconds around an event belong to it.
func quietAt(l []entry, i int) bool {
	return l[i].motion == 0 && (i == 0 || l[i-1].motion <= 0) && (i+1 == len(l) || l[i+1].motion <= 0)
}

// plan picks the recordings to delete, oldest first.
func (a *Archive) plan(now time.Time, p Policy, quotaTotal, quotaUsed int64) []victim {
	a.mu.RLock()
	defer a.mu.RUnlock()
	var out, rest []victim
	var kept int64
	for cam, l := range a.cameras {
		days := p.Days
		if d := p.CameraDays[cam]; d > 0 {
			days = d
		}
		cut := now.Add(-time.Duration(days * 24 * float64(time.Hour))).UnixMilli()
		quiet := now.Add(-time.Duration(p.QuietDays * 24 * float64(time.Hour))).UnixMilli()
		for i, e := range l {
			e.end = endOf(l, i)
			if days > 0 && e.end < cut || p.QuietDays > 0 && e.end < quiet && quietAt(l, i) {
				out = append(out, victim{cam, e})
			} else {
				kept += e.size
				rest = append(rest, victim{cam, e})
			}
		}
	}
	var expired int64
	for _, v := range out {
		expired += v.entry.size
	}
	excess := int64(0)
	if p.MaxSize > 0 {
		excess = kept - int64(p.MaxSize)
	}
	if p.MinFree > 0 && quotaTotal > 0 {
		excess = max(excess, int64(p.MinFree)-(quotaTotal-quotaUsed)-expired)
	}
	if excess > 0 {
		sort.Slice(rest, func(i, j int) bool { return rest[i].entry.start < rest[j].entry.start })
		limit := now.Add(-keepAlways).UnixMilli()
		for _, v := range rest {
			if excess <= 0 || v.entry.end > limit {
				break
			}
			excess -= v.entry.size
			out = append(out, v)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].entry.start < out[j].entry.start })
	return out
}

// sweep reads the quota and deletes what the policy no longer keeps.
func (a *Archive) sweep(ctx context.Context, lib upload.Library, gen int, p Policy) {
	total, used, err := lib.Quota(ctx)
	if err != nil {
		a.note("read storage quota", err)
		total = 0
	}
	a.mu.Lock()
	if a.gen != gen {
		a.mu.Unlock()
		return
	}
	a.total, a.used = total, used
	low := a.lastLow
	a.mu.Unlock()
	if !p.Enabled || !p.Leader {
		return
	}
	if time.Since(low) < settle {
		total = 0
	}
	victims := a.plan(time.Now(), p, total, used)
	if len(victims) == 0 {
		return
	}
	if total > 0 && total-used < int64(p.MinFree) {
		a.mu.Lock()
		a.lastLow = time.Now()
		a.mu.Unlock()
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	jobs := make(chan victim)
	var wg sync.WaitGroup
	var mu sync.Mutex
	done := map[string]map[string]bool{}
	var count, freed int64
	for range deleteWorkers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for v := range jobs {
				if err := lib.Delete(ctx, v.entry.ref); err != nil {
					if ctx.Err() == nil {
						a.note("delete old recordings", err)
					}
					cancel() // try again at the next sweep
					continue
				}
				mu.Lock()
				if done[v.camera] == nil {
					done[v.camera] = map[string]bool{}
				}
				done[v.camera][v.entry.ref] = true
				count++
				freed += v.entry.size
				mu.Unlock()
			}
		}()
	}
feed:
	for _, v := range victims {
		select {
		case jobs <- v:
		case <-ctx.Done():
			break feed
		}
	}
	close(jobs)
	wg.Wait()

	a.mu.Lock()
	defer a.mu.Unlock()
	if a.gen != gen {
		return
	}
	for cam, refs := range done {
		l := make([]entry, 0, len(a.cameras[cam]))
		for _, e := range a.cameras[cam] {
			if refs[e.ref] {
				a.bytes[cam] -= e.size
			} else {
				l = append(l, e)
			}
		}
		a.cameras[cam] = l
	}
	a.deleted += count
	a.freed += freed
	a.log.Info("old recordings deleted", "recordings", count, "size", config.FormatBytes(freed), "planned", len(victims))
}
