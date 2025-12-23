// Package sysmem reports how much memory the system can give the buffer.
// It reads /proc and the cgroup filesystem only; it never writes anything.
package sysmem

// Info is a snapshot of system memory.
type Info struct {
	// Total is the memory installed, or the cgroup limit when lower.
	Total uint64
	// Available is what can be allocated without swapping, also bounded by
	// the cgroup limit.
	Available uint64
	// Known is false when the platform gave no figures.
	Known bool
	// Source names where the figures came from.
	Source string
}

// Reader returns memory figures. It is swappable for tests.
type Reader func() Info

// Read returns the current figures for this platform.
var Read Reader = read
