package memory

import (
	"testing"

	"aerie/internal/config"
	"aerie/internal/sysmem"
)

const mib = 1 << 20

func TestCompute(t *testing.T) {
	cfg := config.MemoryConfig{Min: 100 * mib, Max: 1000 * mib, MaxPercent: 50, Reserve: 200 * mib}
	cases := []struct {
		name     string
		info     sysmem.Info
		used     int64
		want     int64
		pressure bool
	}{
		{"half of headroom", sysmem.Info{Known: true, Available: 1000 * mib}, 0, 400 * mib, false},
		{"own usage counts as headroom", sysmem.Info{Known: true, Available: 800 * mib}, 200 * mib, 400 * mib, false},
		{"capped at max", sysmem.Info{Known: true, Available: 8000 * mib}, 0, 1000 * mib, false},
		{"floored at min", sysmem.Info{Known: true, Available: 300 * mib}, 0, 100 * mib, true},
		{"no memory at all still gets min", sysmem.Info{Known: true, Available: 0}, 0, 100 * mib, true},
		{"unknown platform uses max", sysmem.Info{}, 0, 1000 * mib, false},
	}
	for _, c := range cases {
		got, p := Compute(cfg, c.info, c.used)
		if got != c.want || p != c.pressure {
			t.Errorf("%s: got %d MiB pressure=%v, want %d MiB pressure=%v", c.name, got/mib, p, c.want/mib, c.pressure)
		}
	}
}

func TestGovernorAdapts(t *testing.T) {
	avail := uint64(2000 * mib)
	cfg := config.MemoryConfig{Min: 100 * mib, MaxPercent: 50, Reserve: 0, PollInterval: 1}
	g := New(cfg, func() int64 { return 0 }, nil)
	g.setLimit = false
	g.SetReader(func() sysmem.Info { return sysmem.Info{Known: true, Available: avail} })
	var seen []int64
	g.OnChange(func(b int64) { seen = append(seen, b) })
	if b := g.Recompute(); b != 1000*mib {
		t.Fatalf("budget %d", b/mib)
	}
	avail = 400 * mib // another app grabbed memory
	if b := g.Recompute(); b != 200*mib {
		t.Fatalf("budget %d", b/mib)
	}
	if len(seen) != 2 {
		t.Fatalf("listeners called %d times", len(seen))
	}
}
