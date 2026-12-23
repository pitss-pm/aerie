package node

import (
	"maps"
	"path/filepath"

	"aerie/internal/backup"
	"aerie/internal/camdb"
	"aerie/internal/config"
	"aerie/internal/source"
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
	// The file's cameras go by the names chosen for them in the UI.
	file := maps.Clone(n.cfg.FileCameras)
	var added map[string]config.AddedCamera
	if d := n.saved.Discovery; d != nil {
		added = d.Added
		for from, to := range d.Renamed {
			if cam, ok := file[from]; ok {
				delete(file, from)
				file[to] = cam
			}
		}
	}
	found := func(name string) bool { return added[name] != (config.AddedCamera{}) }
	cams, err := db.Import(file, maps.Clone(pool.Cameras), found)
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
	// Backups snapshot this database and the settings file, and go to the
	// same storage as the recordings.
	checkDB := func(p string) error {
		d, err := camdb.Open(p)
		if err != nil {
			return err
		}
		return d.Close()
	}
	n.backups = backup.New(path, n.cfg.Node.SettingsFile, db.Snapshot, checkDB, source.Version)
	return pool
}

// Cameras is the camera database, or nil when there is no settings file to
// keep it beside.
func (n *Node) Cameras() *camdb.DB { return n.cameras }

// Backups creates, lists and restores backups of the configuration, or nil
// when there is no camera database to back up.
func (n *Node) Backups() *backup.Service { return n.backups }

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

// renameRecord moves a camera's row to its new name.
func (n *Node) renameRecord(from, to string) {
	if n.cameras == nil {
		return
	}
	if err := n.cameras.Rename(from, to); err != nil {
		n.log.Warn("cannot rename the camera in the database", "camera", from, "err", err)
	}
}
