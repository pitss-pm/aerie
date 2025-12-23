//go:build !linux

package sysmem

// read has no portable source outside Linux/Android; the governor then runs
// on the configured min/max only.
func read() Info { return Info{Source: "unknown"} }
