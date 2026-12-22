//go:build !linux && !darwin

package sysload

import "time"

func read() counters {
	return counters{at: time.Now(), total: Unknown, own: ownTime(), netIn: Unknown, netOut: Unknown, diskRead: Unknown, diskWrite: Unknown, temp: Unknown}
}
