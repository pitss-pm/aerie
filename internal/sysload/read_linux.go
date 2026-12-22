//go:build linux

package sysload

import (
	"os"
	"strings"
	"time"
)

func read() counters {
	file := func(name string) string {
		b, _ := os.ReadFile(name)
		return string(b)
	}
	c := counters{at: time.Now()}
	sys := os.DirFS("/sys")
	c.temp = sysTemp(sys)
	if b, ok := sysBattery(sys); ok {
		c.battery = &b
	}
	c.busy, c.total = parseStat(file("/proc/stat"))
	c.netIn, c.netOut = parseNet(file("/proc/net/dev"))
	c.diskRead, c.diskWrite = parseDisks(file("/proc/diskstats"))
	c.own = Unknown
	// Inside a container its own cgroup is the root of what it sees, and
	// covers ffmpeg as well. Elsewhere the root is the whole machine.
	if strings.TrimSpace(file("/proc/self/cgroup")) == "0::/" && os.Getpid() < 100 {
		c.own = parseCgroup(file("/sys/fs/cgroup/cpu.stat"))
	}
	if c.own < 0 {
		c.own = ownTime()
	}
	return c
}
