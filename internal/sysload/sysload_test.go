package sysload

import (
	"testing"
	"time"
)

func TestParse(t *testing.T) {
	if b, n := parseStat("cpu  100 5 45 800 50 0 0 0 20 0\ncpu0 1 1 1 1 1\n"); b != 150 || n != 1000 {
		t.Error("stat", b, n)
	}
	if _, n := parseStat(""); n != Unknown {
		t.Error("stat of nothing", n)
	}
	net := `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0
  eno1: 1000 1 0 0 0 0 0 0 50 1 0 0 0 0 0 0
wlp3s0:200 1 0 0 0 0 0 0 7 1 0 0 0 0 0 0
docker0: 5 1 0 0 0 0 0 0 5 1 0 0 0 0 0 0
   wg0: 5 1 0 0 0 0 0 0 5 1 0 0 0 0 0 0
`
	if in, out := parseNet(net); in != 1200 || out != 57 {
		t.Error("net", in, out)
	}
	disks := `   8       0 sda 10 0 100 5 20 0 200 5 0 0 0
   8       1 sda1 10 0 100 5 20 0 200 5 0 0 0
 259       0 nvme0n1 1 0 4 0 1 0 2 0 0 0 0
 259       1 nvme0n1p1 1 0 4 0 1 0 2 0 0 0 0
 253       0 dm-0 1 0 4 0 1 0 2 0 0 0 0
`
	if r, w := parseDisks(disks); r != 104*512 || w != 202*512 {
		t.Error("disks", r, w)
	}
	if r, w := parseDisks("   7 0 loop0 1 0 4 0 1 0 2 0"); r != Unknown || w != Unknown {
		t.Error("no disks", r, w)
	}
	if v := parseCgroup("usage_usec 2500000\nuser_usec 1\n"); v != 2.5 {
		t.Error("cgroup", v)
	}
}

func TestBetween(t *testing.T) {
	at := time.Unix(1000, 0)
	a := counters{at: at, busy: 100, total: 1000, own: 1, netIn: 1000, netOut: 500, diskRead: Unknown, diskWrite: 0}
	b := counters{at: at.Add(2 * time.Second), busy: 150, total: 1200, own: 2, netIn: 3000, netOut: 400, diskRead: Unknown, diskWrite: 4096}
	want := Load{Cores: 4, CPU: 25, Own: 12.5, NetIn: 1000, NetOut: Unknown, DiskRead: Unknown, DiskWrite: 2048}
	if got := between(a, b, 4); got != want {
		t.Errorf("%+v", got)
	}
}
