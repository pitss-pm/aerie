package node

import (
	"errors"
	"os"

	"aerie/internal/hwaccel"
)

// ErrNoConfigFile means the node was not started from a writable config file,
// so there is nowhere for the UI to write the configuration back.
var ErrNoConfigFile = errors.New("the configuration was not read from a writable file (it came from stdin, a URL or AERIE_CONFIG)")

// WriteConfigYAML writes the current configuration — the live cameras and
// settings — to the file the node was started from. The previous contents are
// kept beside it with a .bak suffix. The written file is private (0600): it
// holds camera URLs and storage credentials, though never a device key, which
// lives only in the camera database. The path written is returned.
//
// The node reads its configuration only at start, so a change here takes
// effect at the next restart.
func (n *Node) WriteConfigYAML() (string, error) {
	path := n.cfg.SourcePath
	if path == "" {
		return "", ErrNoConfigFile
	}
	// Export the static configuration with the live pool (cameras and
	// storage) swapped in, so the file mirrors what is running now.
	export := *n.cfg
	export.Pool = *n.Pool()
	export.Alerts = n.Alerts()
	if mode := n.gpu.Status().Mode; mode != hwaccel.Off || export.Node.GPU != "" {
		export.Node.GPU = mode // may have been chosen in the UI
	}
	b, err := export.ExportYAML()
	if err != nil {
		return "", err
	}
	// Keep the old file as a backup before replacing it.
	if old, err := os.ReadFile(path); err == nil {
		if err := os.WriteFile(path+".bak", old, 0o600); err != nil {
			return "", err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	// Write atomically: a new file alongside, then rename over the old one.
	tmp := path + ".writing"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return "", err
	}
	return path, nil
}
