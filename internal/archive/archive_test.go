package archive

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
	"aerie/internal/upload"
)

var now = time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

type fakeLib struct {
	upload.Discard
	mu          sync.Mutex
	objs        map[string]upload.Object
	total, used int64
	opens       int
	failDelete  bool
	settings    []byte
	settingsErr error
}

func (f *fakeLib) LoadSettings(context.Context) ([]byte, error) { return f.settings, f.settingsErr }
func (f *fakeLib) SaveSettings(_ context.Context, b []byte) error {
	f.settings = b
	return f.settingsErr
}

func (f *fakeLib) PutRef(context.Context, string, io.Reader, int64, map[string]string) (string, error) {
	return "", nil
}
func (f *fakeLib) List(_ context.Context, from time.Time, page func([]upload.Object) error) error {
	f.mu.Lock()
	var out []upload.Object
	for _, o := range f.objs {
		if o.Start.After(from) {
			out = append(out, o)
		}
	}
	f.mu.Unlock()
	return page(out)
}
func (f *fakeLib) Open(_ context.Context, ref string) (io.ReadCloser, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.opens++
	return io.NopCloser(strings.NewReader("video " + ref)), nil
}
func (f *fakeLib) Delete(_ context.Context, ref string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failDelete {
		return errors.New("denied")
	}
	f.used -= f.objs[ref].Size
	delete(f.objs, ref)
	return nil
}
func (f *fakeLib) Quota(context.Context) (int64, int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.total, f.used, nil
}

// hourly makes one 100 byte recording an hour, the newest ending at now.
func hourly(cam string, hours int) *fakeLib {
	f := &fakeLib{objs: map[string]upload.Object{}}
	for i := 1; i <= hours; i++ {
		s := now.Add(-time.Duration(i) * time.Hour)
		ref := fmt.Sprintf("%s-%d", cam, i)
		f.objs[ref] = upload.Object{Camera: cam, Start: s, End: s.Add(time.Hour), Size: 100, Ref: ref}
	}
	return f
}

func indexed(t *testing.T, f *fakeLib) *Archive {
	t.Helper()
	a := New(func(string) *buffer.Ring { return nil }, slog.New(slog.DiscardHandler))
	a.SetLibrary(f)
	if err := a.list(context.Background(), f, 1, time.Time{}); err != nil {
		t.Fatal(err)
	}
	return a
}

func TestPlan(t *testing.T) {
	a := indexed(t, hourly("yard", 72))
	// A recording that ends exactly at the limit is kept.
	for _, c := range []struct {
		name        string
		p           Policy
		total, used int64
		want        int
	}{
		{name: "no limits keep everything", want: 0},
		{name: "days", p: Policy{RetentionConfig: config.RetentionConfig{Days: 2}}, want: 23},
		{name: "camera overrides days", p: Policy{RetentionConfig: config.RetentionConfig{Days: 2}, CameraDays: map[string]float64{"yard": 1}}, want: 47},
		{name: "longer camera days", p: Policy{RetentionConfig: config.RetentionConfig{Days: 1}, CameraDays: map[string]float64{"yard": 90}}, want: 0},
		{name: "max size", p: Policy{RetentionConfig: config.RetentionConfig{MaxSize: 5000}}, want: 22},
		{name: "min free", p: Policy{RetentionConfig: config.RetentionConfig{MinFree: 1000}}, total: 10000, used: 9500, want: 5},
		{name: "enough free", p: Policy{RetentionConfig: config.RetentionConfig{MinFree: 1000}}, total: 10000, used: 9000, want: 0},
		{name: "expired video counts towards free space", p: Policy{RetentionConfig: config.RetentionConfig{Days: 2, MinFree: 1000}}, total: 10000, used: 9500, want: 23},
		{name: "unknown quota is ignored", p: Policy{RetentionConfig: config.RetentionConfig{MinFree: 1 << 40}}, want: 0},
		{name: "the newest hour survives a full account", p: Policy{RetentionConfig: config.RetentionConfig{MinFree: 1 << 40}}, total: 1 << 41, used: 1 << 41, want: 71},
	} {
		v := a.plan(now, c.p, c.total, c.used)
		if len(v) != c.want {
			t.Errorf("%s: %d deletions, want %d", c.name, len(v), c.want)
		}
		for i := 1; i < len(v); i++ {
			if v[i].entry.start < v[i-1].entry.start {
				t.Errorf("%s: not oldest first", c.name)
			}
		}
		if len(v) > 0 && v[0].entry.ref != "yard-72" {
			t.Errorf("%s: started with %s", c.name, v[0].entry.ref)
		}
	}
}

func TestSweepOnlyWhenEnabledAndLeader(t *testing.T) {
	for _, c := range []struct {
		enabled, leader bool
		left            int
	}{{false, true, 10}, {true, false, 10}, {true, true, 5}} {
		f := hourly("yard", 10)
		a := indexed(t, f)
		p := Policy{RetentionConfig: config.RetentionConfig{Enabled: c.enabled, MaxSize: 500}, Leader: c.leader}
		a.sweep(context.Background(), f, 1, p)
		if len(f.objs) != c.left || a.Stats().Recordings != c.left || a.Stats().Bytes != int64(c.left)*100 {
			t.Errorf("%+v: %d left in storage, index says %+v", c, len(f.objs), a.Stats())
		}
	}
}

func TestSweepForSpaceWaitsForTheQuotaToSettle(t *testing.T) {
	f := hourly("yard", 50)
	f.total, f.used = 10000, 9500
	a := indexed(t, f)
	p := Policy{RetentionConfig: config.RetentionConfig{Enabled: true, MinFree: 1000}, Leader: true}
	a.sweep(context.Background(), f, 1, p)
	f.used = 9500 // the account has not noticed yet
	a.sweep(context.Background(), f, 1, p)
	if len(f.objs) != 45 {
		t.Fatalf("%d left, want 45", len(f.objs))
	}
}

func TestFailedDeleteStaysIndexed(t *testing.T) {
	f := hourly("yard", 10)
	f.failDelete = true
	a := indexed(t, f)
	a.sweep(context.Background(), f, 1, Policy{RetentionConfig: config.RetentionConfig{Enabled: true, MaxSize: 500}, Leader: true})
	if st := a.Stats(); st.Recordings != 10 || st.LastError == "" || st.Deleted != 0 {
		t.Fatalf("%+v", st)
	}
}

func TestRangeMergesMemoryAndStorage(t *testing.T) {
	st := buffer.NewStore(func() int64 { return 1 << 30 }, nil)
	ring := st.Ring("yard", config.BufferConfig{HotWindow: config.Duration(time.Hour)}, true)
	t0 := time.Now().Add(-time.Minute).Truncate(time.Millisecond)
	for i := range 3 {
		ring.Cut(t0.Add(time.Duration(i)*10*time.Second), true)
		fmt.Fprintf(ring, "memory %d", i)
	}
	ring.Cut(t0.Add(30*time.Second), true) // still open
	f := &fakeLib{objs: map[string]upload.Object{}}
	a := New(func(string) *buffer.Ring { return ring }, slog.New(slog.DiscardHandler))
	a.SetLibrary(f)
	a.Add(upload.Object{Camera: "yard", Start: t0.Add(-10 * time.Second), End: t0, Size: 9, Ref: "old"})
	a.Add(upload.Object{Camera: "yard", Start: t0, End: t0.Add(10 * time.Second), Size: 8, Ref: "both"})

	got := a.Range("yard", t0.Add(-time.Hour), time.Now())
	if len(got) != 4 {
		t.Fatalf("%d recordings: %v", len(got), got)
	}
	for i := 1; i < len(got); i++ {
		if !got[i].Start.Equal(got[i-1].End) {
			t.Fatalf("gap before %d", i)
		}
	}
	read := func(i int) string {
		b, err := a.Read(context.Background(), "yard", got[i].Start)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	if read(0) != "video old" || read(0) != "video old" || read(1) != "memory 0" || f.opens != 1 {
		t.Fatalf("%q %q, %d downloads", read(0), read(1), f.opens)
	}
	if _, err := a.Read(context.Background(), "yard", t0.Add(-time.Hour)); !errors.Is(err, ErrGone) {
		t.Fatal(err)
	}
}

func TestUnknownEnds(t *testing.T) {
	a := indexed(t, &fakeLib{})
	for _, s := range []int{0, 12, 500} { // seconds; the last two are far apart
		at := now.Add(time.Duration(s) * time.Second)
		a.Add(upload.Object{Camera: "c", Start: at, Ref: at.String()})
	}
	got := a.Range("c", now, now.Add(time.Hour))
	if len(got) != 3 || got[0].End.Sub(got[0].Start) != 12*time.Second || got[1].End.Sub(got[1].Start) != unknownLength {
		t.Fatalf("%v", got)
	}
}

// The same object can be listed twice with another one between them: equal
// starts from two nodes must not make it count twice.
func TestAddDeduplicatesByRef(t *testing.T) {
	a := indexed(t, &fakeLib{})
	same := upload.Object{Camera: "yard", Start: now, End: now.Add(time.Second), Size: 10, Ref: "same"}
	a.Add(same)
	a.Add(upload.Object{Camera: "yard", Start: now, End: now.Add(time.Second), Size: 20, Ref: "other"})
	a.Add(same)
	if st := a.Stats(); st.Recordings != 2 || st.Bytes != 30 {
		t.Fatalf("%d recordings, %d bytes", st.Recordings, st.Bytes)
	}
}

func TestSettings(t *testing.T) {
	f := hourly("yard", 72)
	f.total, f.used = 1e12, 1e11
	shift := time.Since(now) // plan() is asked about the real present
	for k, o := range f.objs {
		o.Start, o.End = o.Start.Add(shift), o.End.Add(shift)
		f.objs[k] = o
	}
	a := indexed(t, f)
	ctx := context.Background()
	if _, err := a.Settings(); !errors.Is(err, ErrNotReady) {
		t.Fatal("settings before they were loaded:", err)
	}
	a.policy = func() Policy { return Policy{CameraDays: map[string]float64{"yard": 90, "door": 90}, Leader: true} }
	if err := a.loadSettings(ctx, f, 1); err != nil {
		t.Fatal(err)
	}
	if s, err := a.Settings(); err != nil || s.Enabled || s.Days != 90 || len(s.CameraDays) != 0 {
		t.Fatalf("from the configuration: %+v %v", s, err)
	}
	want := Settings{Enabled: true, Days: 2, CameraDays: map[string]float64{"door": 5}}
	if p, err := a.Preview(want); err != nil || p.Recordings < 23 || p.Recordings > 24 || len(f.objs) != 72 {
		t.Fatalf("preview %+v %v, %d left", p, err, len(f.objs))
	}
	if err := a.Save(ctx, want); err != nil {
		t.Fatal(err)
	}

	// After a restart the saved choice wins over the configuration.
	b := indexed(t, f)
	b.policy = a.policy
	if err := b.loadSettings(ctx, f, 1); err != nil {
		t.Fatal(err)
	}
	if s, _ := b.Settings(); !s.Enabled || s.Days != 2 || s.CameraDays["door"] != 5 {
		t.Fatalf("%+v", s)
	}
	b.sweep(ctx, f, 1, b.effective(b.policy()))
	if n := len(f.objs); n < 48 || n > 49 {
		t.Fatalf("%d left", n)
	}

	for _, bad := range []Settings{{Enabled: true}, {Days: 0.5}, {Days: -1}, {MaxSize: 5}, {MinFree: -1}, {CameraDays: map[string]float64{"a": 0}}} {
		if bad.Validate() == nil || a.Save(ctx, bad) == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
	f.settings = []byte("{broken")
	if b.loadSettings(ctx, f, 1) == nil {
		t.Error("accepted broken settings")
	}
}

// When the settings cannot be read, the configuration must not step in and
// delete: it may be stricter than what was chosen.
func TestNoDeletionWithoutSettings(t *testing.T) {
	f := hourly("yard", 72)
	f.settingsErr = errors.New("offline")
	a := New(func(string) *buffer.Ring { return nil }, slog.New(slog.DiscardHandler))
	a.SetLibrary(f)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		a.Run(ctx, func() Policy {
			return Policy{RetentionConfig: config.RetentionConfig{Enabled: true, Days: 1}, Leader: true}
		})
	}()
	for range 100 {
		if a.Stats().LastError != "" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond)
	cancel()
	<-done
	if a.Stats().LastError == "" || len(f.objs) != 72 {
		t.Fatalf("%d left, %+v", len(f.objs), a.Stats())
	}
}

func TestQuietVideo(t *testing.T) {
	f := hourly("yard", 72)
	a := indexed(t, f)
	l := a.cameras["yard"]
	for i := range l {
		l[i].motion = 0
	}
	l[10].motion = 3  // keeps 9 and 11 as well
	l[20].motion = -1 // not analysed, so it stays
	p := Policy{RetentionConfig: config.RetentionConfig{QuietDays: 1}, Leader: true}
	got := map[int64]bool{}
	for _, v := range a.plan(now, p, 0, 0) {
		got[v.entry.start] = true
	}
	if len(got) < 40 || len(got) > 48-4 {
		t.Fatalf("%d planned", len(got))
	}
	for _, i := range []int{9, 10, 11, 20, 60} {
		if got[l[i].start] {
			t.Errorf("recording %d would be deleted", i)
		}
	}
	if p.QuietDays = 0; len(a.plan(now, p, 0, 0)) != 0 {
		t.Error("deleted without a limit")
	}
}
