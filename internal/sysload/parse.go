package sysload

import (
	"regexp"
	"strconv"
	"strings"
)

func num(s string) float64 {
	v, _ := strconv.ParseFloat(s, 64)
	return v
}

// parseStat reads the first line of /proc/stat.
func parseStat(s string) (busy, total float64) {
	line, _, _ := strings.Cut(s, "\n")
	f := strings.Fields(line)
	if len(f) < 6 || f[0] != "cpu" {
		return 0, Unknown
	}
	// Guest time, after the first eight, is already part of user time.
	for i, v := range f[1:min(len(f), 9)] {
		total += num(v)
		if i != 3 && i != 4 { // idle and waiting for disks
			busy += num(v)
		}
	}
	return busy, total
}

// virtual interfaces carry traffic that a real one counts too.
var virtual = regexp.MustCompile(`^(lo|docker|veth|br-|virbr|vnet|tun|tap|wg|utun|tailscale|dummy|ifb|cni|flannel|cali|kube|rmnet_ipa|bond|team)`)

// parseNet reads /proc/net/dev.
func parseNet(s string) (in, out float64) {
	found := false
	for _, line := range strings.Split(s, "\n") {
		name, rest, ok := strings.Cut(line, ":")
		f := strings.Fields(rest)
		if name = strings.TrimSpace(name); !ok || len(f) < 9 || virtual.MatchString(name) || strings.Contains(name, ".") {
			continue
		}
		found = true
		in += num(f[0])
		out += num(f[8])
	}
	if !found {
		return Unknown, Unknown
	}
	return in, out
}

// whole disks, not their partitions nor what is layered on top of them.
var disk = regexp.MustCompile(`^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|hd[a-z]+|nvme\d+n\d+|mmcblk\d+)$`)

// parseDisks reads /proc/diskstats, which counts sectors of 512 bytes.
func parseDisks(s string) (read, written float64) {
	found := false
	for _, line := range strings.Split(s, "\n") {
		f := strings.Fields(line)
		if len(f) < 10 || !disk.MatchString(f[2]) {
			continue
		}
		found = true
		read += num(f[5]) * 512
		written += num(f[9]) * 512
	}
	if !found {
		return Unknown, Unknown
	}
	return read, written
}

// parseCgroup reads cpu.stat, which covers everything in the container.
func parseCgroup(s string) float64 {
	for _, line := range strings.Split(s, "\n") {
		if v, ok := strings.CutPrefix(line, "usage_usec "); ok {
			return num(v) / 1e6
		}
	}
	return Unknown
}
