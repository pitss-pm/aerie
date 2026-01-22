package node

import (
	"os"
	"path/filepath"

	"aerie/internal/config"
	"aerie/internal/mesh"
)

// keptPool returns the pool saved earlier, if it is newer than the configured
// one.
func keptPool(cfg *config.Config) (*config.PoolConfig, error) {
	if cfg.Node.PoolFile == "" || !cfg.Mesh.Enabled {
		return nil, nil
	}
	sealed, err := os.ReadFile(cfg.Node.PoolFile)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	plain, err := mesh.DeriveKeys(cfg.Mesh.Secret).Open(sealed)
	if err != nil {
		return nil, err
	}
	p, err := config.ParsePool(plain)
	if err != nil || !config.Newer(p.Version, p.Hash(), cfg.Pool.Version, cfg.Pool.Hash()) {
		return nil, err
	}
	return p, nil
}

// keep saves the pool for the next start.
func (n *Node) keep(p *config.PoolConfig) {
	path := n.cfg.Node.PoolFile
	if path == "" || n.mesh == nil || p.Blank() {
		return
	}
	b, err := p.Marshal()
	if err == nil {
		b, err = n.mesh.Keys().Seal(b)
	}
	if err == nil {
		var f *os.File
		if f, err = os.CreateTemp(filepath.Dir(path), ".pool-*"); err == nil { // mode 0600
			defer os.Remove(f.Name())
			if _, err = f.Write(b); err == nil {
				err = f.Sync()
			}
			if cerr := f.Close(); err == nil {
				err = cerr
			}
			if err == nil {
				err = os.Rename(f.Name(), path)
			}
		}
	}
	if err != nil {
		n.log.Warn("cannot save the camera list", "err", err)
	}
}
