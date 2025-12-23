//go:build linux

package sysmem

import (
	"bufio"
	"bytes"
	"os"
	"strconv"
	"strings"
)

// read works on Linux and Android, which both expose /proc/meminfo.
func read() Info {
	info := Info{}
	if data, err := os.ReadFile("/proc/meminfo"); err == nil {
		var total, avail, free, cached, buffers uint64
		sc := bufio.NewScanner(bytes.NewReader(data))
		for sc.Scan() {
			fields := strings.Fields(sc.Text())
			if len(fields) < 2 {
				continue
			}
			v, err := strconv.ParseUint(fields[1], 10, 64)
			if err != nil {
				continue
			}
			v *= 1024
			switch fields[0] {
			case "MemTotal:":
				total = v
			case "MemAvailable:":
				avail = v
			case "MemFree:":
				free = v
			case "Cached:":
				cached = v
			case "Buffers:":
				buffers = v
			}
		}
		if avail == 0 {
			// Kernels before 3.14 have no MemAvailable.
			avail = free + cached + buffers
		}
		if total > 0 {
			info = Info{Total: total, Available: avail, Known: true, Source: "meminfo"}
		}
	}
	if limit, usage, ok := cgroupLimit(); ok {
		if !info.Known || limit < info.Total {
			free := uint64(0)
			if limit > usage {
				free = limit - usage
			}
			if !info.Known || free < info.Available {
				info.Available = free
			}
			info.Total = limit
			info.Known = true
			info.Source = "cgroup"
		}
	}
	return info
}

// cgroupLimit returns the memory limit and usage of this process's cgroup,
// if it has one.
func cgroupLimit() (limit, usage uint64, ok bool) {
	// cgroup v2
	if l, err := readUint("/sys/fs/cgroup/memory.max"); err == nil {
		u, _ := readUint("/sys/fs/cgroup/memory.current")
		// Page cache counts against the cgroup but is reclaimable.
		u = subtractStat(u, "/sys/fs/cgroup/memory.stat", "inactive_file")
		return l, u, true
	}
	// cgroup v1
	if l, err := readUint("/sys/fs/cgroup/memory/memory.limit_in_bytes"); err == nil && l < 1<<60 {
		u, _ := readUint("/sys/fs/cgroup/memory/memory.usage_in_bytes")
		u = subtractStat(u, "/sys/fs/cgroup/memory/memory.stat", "total_inactive_file")
		return l, u, true
	}
	return 0, 0, false
}

func readUint(path string) (uint64, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return 0, err
	}
	s := strings.TrimSpace(string(data))
	if s == "max" {
		return 0, os.ErrNotExist
	}
	return strconv.ParseUint(s, 10, 64)
}

func subtractStat(v uint64, path, key string) uint64 {
	data, err := os.ReadFile(path)
	if err != nil {
		return v
	}
	for _, line := range strings.Split(string(data), "\n") {
		f := strings.Fields(line)
		if len(f) == 2 && f[0] == key {
			if n, err := strconv.ParseUint(f[1], 10, 64); err == nil && n < v {
				return v - n
			}
		}
	}
	return v
}
