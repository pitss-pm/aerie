//go:build !unix

package upload

import "errors"

// DiskSpace is not known on this system.
func DiskSpace(string) (total, free int64, err error) { return 0, 0, errors.ErrUnsupported }
