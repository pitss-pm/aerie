package node

import (
	"maps"
	"path/filepath"

	"aerie/internal/camdb"
	"aerie/internal/config"
)

// openCameras opens the camera database, which lives beside the settings file,
// and returns pool with the cameras it holds. Without a settings file there is
// nowhere to keep one.
func (n *Node) openCameras(pool config.PoolConfig) config.PoolConfig {
	if n.cfg.Node.SettingsFile == "" {
		return pool
	}
	path := filepath.Join(filepath.Dir(n.cfg.Node.SettingsFile), "aerie.db")
	db, err := camdb.Open(path)
	if err != nil {
		n.log.Warn("cannot open the camera database; using the configuration", "err", err)
		return pool
	}
	found := func(name string) bool {
		d := n.saved.Discovery
		return d != nil && d.Added[name] != (config.AddedCamera{})
	}
	cams, err := db.Import(n.cfg.FileCameras, maps.Clone(pool.Cameras), found)
	if err != nil {
		n.log.Warn("cannot read the camera database; using the configuration", "err", err)
		db.Close()
		return pool
	}
	was := pool.Cameras
	pool.Cameras = cams
	if r := n.saved.Recording; r != nil {
		r.Apply(&pool)
	}
	config.ApplyCameras(n.saved.Cameras, &pool)
	pool.ApplyDefaults()
	if err := pool.Validate(); err != nil {
		n.log.Warn("the camera database does not fit the configuration; using the configuration", "err", err)
		pool.Cameras = was
		db.Close()
		return pool
	}
	n.cameras = db
	return pool
}

// recordCameras mirrors the cameras in use into the database.
func (n *Node) recordCameras(p *config.PoolConfig) {
	if n.cameras == nil || p.Blank() {
		return
	}
	found := func(name string) bool {
		n.disco.mu.Lock()
		defer n.disco.mu.Unlock()
		return n.disco.adding[name]
	}
	if err := n.cameras.Sync(p.Cameras, found); err != nil {
		n.log.Warn("cannot save the cameras", "err", err)
	}
}
