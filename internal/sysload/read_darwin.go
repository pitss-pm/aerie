//go:build darwin

package sysload

import (
	"context"
	"os/exec"
	"sync"
	"time"
)

// pmset is a program to start, so it is asked less often than the rest.
var pmset struct {
	sync.Mutex
	at      time.Time
	battery *Battery
}

func macBattery() *Battery {
	pmset.Lock()
	defer pmset.Unlock()
	if time.Since(pmset.at) < 30*time.Second {
		return pmset.battery
	}
	pmset.at, pmset.battery = time.Now(), nil
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/bin/pmset", "-g", "batt").Output()
	if b, ok := parsePmset(string(out)); err == nil && ok {
		pmset.battery = &b
	}
	return pmset.battery
}

// macOS gives no temperature without private interfaces, so it stays unknown.
func read() counters {
	return counters{at: time.Now(), total: Unknown, own: ownTime(), netIn: Unknown, netOut: Unknown, diskRead: Unknown, diskWrite: Unknown,
		temp: Unknown, battery: macBattery()}
}
