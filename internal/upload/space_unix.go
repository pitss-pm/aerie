//go:build unix

package upload

import "syscall"

// DiskSpace returns the size of the disk a folder is on and what is free.
func DiskSpace(folder string) (total, free int64, err error) {
	var s syscall.Statfs_t
	if err := syscall.Statfs(folder, &s); err != nil {
		return 0, 0, err
	}
	return int64(s.Blocks) * int64(s.Bsize), int64(s.Bavail) * int64(s.Bsize), nil
}
