// Package camdb keeps the cameras of a node in SQLite, each with where it was
// declared: the configuration file, a network search or a person.
package camdb

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"os"
	"slices"

	"gopkg.in/yaml.v3"
	_ "modernc.org/sqlite" // pure Go, so cross builds need no C compiler

	"aerie/internal/config"
)

// Where a camera was declared.
const (
	YAML       = "yaml"
	Discovered = "discovered"
	Manual     = "manual"
)

// DB is the camera table. Camera addresses can hold passwords, so the file is
// readable by its owner only.
type DB struct{ db *sql.DB }

const schema = `CREATE TABLE IF NOT EXISTS cameras (
	name       TEXT PRIMARY KEY,
	source     TEXT NOT NULL CHECK (source IN ('yaml', 'discovered', 'manual')),
	config     TEXT NOT NULL,
	yaml_hash  TEXT NOT NULL DEFAULT '',
	removed    INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL DEFAULT (datetime('now')),
	updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, body BLOB NOT NULL)`

// Document returns a kept document, or nil.
func (d *DB) Document(name string) ([]byte, error) {
	var b []byte
	err := d.db.QueryRow(`SELECT body FROM documents WHERE name = ?`, name).Scan(&b)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return b, err
}

// SaveDocument keeps a document under a name.
func (d *DB) SaveDocument(name string, body []byte) error {
	_, err := d.db.Exec(`INSERT INTO documents (name, body) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET body = excluded.body`, name, body)
	return err
}

// Open opens or creates the database at path.
func Open(path string) (*DB, error) {
	// Created first, so that SQLite does not make it readable by others.
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	err = f.Chmod(0o600)
	f.Close()
	if err != nil {
		return nil, err
	}
	// A rollback journal, not WAL, keeps everything in the one file.
	db, err := sql.Open("sqlite", (&url.URL{Scheme: "file", Path: path, RawQuery: "_pragma=busy_timeout(5000)"}).String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if err := migrate(db); err != nil {
		db.Close()
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return &DB{db}, nil
}

// migrate brings an older database up to the current schema. Each step is
// written so that running it again on an up-to-date database does nothing.
func migrate(db *sql.DB) error {
	// Device credentials (such as a Tuya local key, used to talk to the
	// camera over the LAN without the vendor's cloud) live in their own
	// columns, not in the config blob, so they never reach a YAML export.
	for _, col := range []string{"device_id", "local_key"} {
		has, err := hasColumn(db, "cameras", col)
		if err != nil {
			return err
		}
		if has {
			continue
		}
		if _, err := db.Exec(`ALTER TABLE cameras ADD COLUMN ` + col + ` TEXT NOT NULL DEFAULT ''`); err != nil {
			return err
		}
	}
	return nil
}

func hasColumn(db *sql.DB, table, col string) (bool, error) {
	r, err := db.Query(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`, table, col)
	if err != nil {
		return false, err
	}
	defer r.Close()
	return r.Next(), r.Err()
}

// Close closes the database.
func (d *DB) Close() error { return d.db.Close() }

// Snapshot writes a consistent copy of the database to dest, which must not
// already exist. It uses VACUUM INTO, so the copy is a clean single file with
// no journal, safe to read or archive even while the database is in use.
func (d *DB) Snapshot(dest string) error {
	if _, err := os.Stat(dest); err == nil {
		return fmt.Errorf("snapshot: %s already exists", dest)
	}
	// The destination is created by SQLite; a vacuumed copy inherits no
	// permissions from us, so tighten it to match the live database.
	if _, err := d.db.Exec(`VACUUM INTO ?`, dest); err != nil {
		return err
	}
	return os.Chmod(dest, 0o600)
}

type row struct {
	source, config, hash string
	removed              bool
}

func rows(tx *sql.Tx) (map[string]row, error) {
	r, err := tx.Query(`SELECT name, source, config, yaml_hash, removed FROM cameras`)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	out := map[string]row{}
	for r.Next() {
		var name string
		var c row
		if err := r.Scan(&name, &c.source, &c.config, &c.hash, &c.removed); err != nil {
			return nil, err
		}
		out[name] = c
	}
	return out, r.Err()
}

func put(tx *sql.Tx, name string, c row) error {
	_, err := tx.Exec(`INSERT INTO cameras (name, source, config, yaml_hash, removed) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (name) DO UPDATE SET source = excluded.source, config = excluded.config,
		yaml_hash = excluded.yaml_hash, removed = excluded.removed, updated_at = datetime('now')`,
		name, c.source, c.config, c.hash, c.removed)
	return err
}

func encode(c config.CameraConfig) (string, error) {
	b, err := yaml.Marshal(c)
	return string(b), err
}

func (d *DB) change(f func(tx *sql.Tx, have map[string]row) error) error {
	tx, err := d.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	have, err := rows(tx)
	if err != nil {
		return err
	}
	if err := f(tx, have); err != nil {
		return err
	}
	return tx.Commit()
}

// Import takes in the cameras of the configuration file and returns the ones
// to run. It can be done any number of times:
//
//   - a camera new to the database is added;
//   - one whose entry in the file changed takes the new entry;
//   - otherwise what the database holds stays, with what changed since, such
//     as a new address;
//   - one removed from the file goes, unless a search or a person declared it.
//
// now is how the cameras are set up with everything else applied; those in it
// but not in file were found by searching (found) or added by hand.
func (d *DB) Import(file, now map[string]config.CameraConfig, found func(name string) bool) (map[string]config.CameraConfig, error) {
	out := map[string]config.CameraConfig{}
	err := d.change(func(tx *sql.Tx, have map[string]row) error {
		for _, name := range slices.Sorted(maps.Keys(file)) {
			entry, err := encode(file[name])
			if err != nil {
				return err
			}
			sum := sha256.Sum256([]byte(entry))
			hash := hex.EncodeToString(sum[:])
			old, ok := have[name]
			if ok && old.source == YAML && old.hash == hash {
				continue
			}
			cam, set := now[name]
			if !set {
				cam = file[name]
			}
			c := row{source: YAML, hash: hash, config: old.config}
			// A camera already known by another source keeps its settings.
			if !ok || old.source == YAML || old.removed {
				if c.config, err = encode(cam); err != nil {
					return err
				}
			}
			have[name] = c
			if err := put(tx, name, c); err != nil {
				return err
			}
		}
		for name, c := range have {
			if _, listed := file[name]; c.source == YAML && !listed {
				if _, err := tx.Exec(`DELETE FROM cameras WHERE name = ?`, name); err != nil {
					return err
				}
				delete(have, name)
				delete(now, name)
			}
		}
		for name, cam := range now {
			if _, ok := have[name]; ok {
				continue
			}
			text, err := encode(cam)
			if err != nil {
				return err
			}
			c := row{source: sourceOf(name, found), config: text}
			have[name] = c
			if err := put(tx, name, c); err != nil {
				return err
			}
		}
		for name, c := range have {
			if c.removed {
				continue
			}
			var cam config.CameraConfig
			if err := yaml.Unmarshal([]byte(c.config), &cam); err != nil {
				return fmt.Errorf("camera %s: %w", name, err)
			}
			out[name] = cam
		}
		return nil
	})
	return out, err
}

func sourceOf(name string, found func(string) bool) string {
	if found != nil && found(name) {
		return Discovered
	}
	return Manual
}

// Sync records the cameras as they now run: new ones with their source,
// changed ones, and those no longer there as removed.
func (d *DB) Sync(cams map[string]config.CameraConfig, found func(name string) bool) error {
	return d.change(func(tx *sql.Tx, have map[string]row) error {
		for name, cam := range cams {
			text, err := encode(cam)
			if err != nil {
				return err
			}
			c, ok := have[name]
			if !ok || c.removed && c.source != YAML {
				c.source = sourceOf(name, found)
			}
			if ok && !c.removed && c.config == text {
				continue
			}
			c.config, c.removed = text, false
			if err := put(tx, name, c); err != nil {
				return err
			}
		}
		for name, c := range have {
			if _, ok := cams[name]; !ok && !c.removed {
				c.removed = true
				if err := put(tx, name, c); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// Rename gives a camera another name, keeping the rest of its row.
func (d *DB) Rename(from, to string) error {
	return d.change(func(tx *sql.Tx, have map[string]row) error {
		if _, ok := have[from]; !ok {
			return nil
		}
		if _, err := tx.Exec(`DELETE FROM cameras WHERE name = ?`, to); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE cameras SET name = ?, removed = 0, updated_at = datetime('now') WHERE name = ?`, to, from)
		return err
	})
}

// A Key is a camera's device credentials for talking to it directly, such as
// a Tuya device id and local key. It is kept out of the config blob, so a YAML
// export never carries it, but it is included in a settings backup.
type Key struct {
	DeviceID string `json:"device_id"`
	LocalKey string `json:"local_key"`
}

// Set reports whether the key holds anything.
func (k Key) Set() bool { return k.DeviceID != "" || k.LocalKey != "" }

// SetKey records a camera's device credentials. The camera must be present and
// not removed; a camera unknown to the database is rejected, so a stray name
// cannot leave an orphaned key behind.
func (d *DB) SetKey(name string, k Key) error {
	res, err := d.db.Exec(`UPDATE cameras SET device_id = ?, local_key = ?, updated_at = datetime('now')
		WHERE name = ? AND removed = 0`, k.DeviceID, k.LocalKey, name)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return fmt.Errorf("camera %q not found", name)
	}
	return nil
}

// ClearKey removes a camera's device credentials, leaving the rest of its row.
// A camera with no key, or none by that name, is not an error.
func (d *DB) ClearKey(name string) error {
	_, err := d.db.Exec(`UPDATE cameras SET device_id = '', local_key = '', updated_at = datetime('now')
		WHERE name = ?`, name)
	return err
}

// Key returns a camera's device credentials. ok is false when the camera is
// unknown or removed; a present camera with no key set returns a zero Key and
// ok true.
func (d *DB) Key(name string) (k Key, ok bool, err error) {
	row := d.db.QueryRow(`SELECT device_id, local_key FROM cameras WHERE name = ? AND removed = 0`, name)
	switch err := row.Scan(&k.DeviceID, &k.LocalKey); err {
	case nil:
		return k, true, nil
	case sql.ErrNoRows:
		return Key{}, false, nil
	default:
		return Key{}, false, err
	}
}

// Keys returns the device credentials of every present camera that has one.
func (d *DB) Keys() (map[string]Key, error) {
	r, err := d.db.Query(`SELECT name, device_id, local_key FROM cameras
		WHERE removed = 0 AND (device_id != '' OR local_key != '')`)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	out := map[string]Key{}
	for r.Next() {
		var name string
		var k Key
		if err := r.Scan(&name, &k.DeviceID, &k.LocalKey); err != nil {
			return nil, err
		}
		out[name] = k
	}
	return out, r.Err()
}

// Sources tells where each camera was declared.
func (d *DB) Sources() (map[string]string, error) {
	out := map[string]string{}
	err := d.change(func(_ *sql.Tx, have map[string]row) error {
		for name, c := range have {
			if !c.removed {
				out[name] = c.source
			}
		}
		return nil
	})
	return out, err
}
