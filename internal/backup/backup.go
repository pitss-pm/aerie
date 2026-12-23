// Package backup saves and restores a node's own configuration: the camera
// database (aerie.db, which holds the cameras and their device keys), the
// user's settings file, and the retention and storage settings that live on
// the storage backend. A backup is a single zip, stored next to the
// recordings on the camera storage backend, and listed in a small local index
// so it can be found again after a restart.
//
// The package is deliberately storage-agnostic: it talks to the backend
// through the small Store interface (satisfied by upload.Library) and takes
// the database snapshot and database check as functions, so its behaviour can
// be tested without SQLite or a real cloud.
package backup

import (
	"archive/zip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

// Store is the part of the storage backend a backup needs. upload.Library
// satisfies it. Open takes the ref that PutRef returned.
type Store interface {
	PutRef(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) (ref string, err error)
	Open(ctx context.Context, ref string) (io.ReadCloser, error)
	Delete(ctx context.Context, ref string) error
	LoadSettings(ctx context.Context) ([]byte, error)
	SaveSettings(ctx context.Context, b []byte) error
}

// The names of the members inside a backup zip. Only these are ever written
// or read; an entry under any other name is refused on restore, which also
// stops a crafted archive from escaping its directory.
const (
	manifestName  = "manifest.json"
	dbName        = "aerie.db"
	settingsName  = "settings.yaml"
	retentionName = "retention.json"
)

// formatVersion is bumped if the zip layout ever changes incompatibly.
const formatVersion = 1

// ErrNotFound is returned for a backup id the index does not hold.
var ErrNotFound = errors.New("backup not found")

// ErrCorrupt means a downloaded backup failed its checks; nothing was changed.
var ErrCorrupt = errors.New("backup is corrupt")

// Manifest travels inside the zip and records what the backup holds.
type Manifest struct {
	Format  int               `json:"format"`
	Created time.Time         `json:"created"`
	App     string            `json:"app"`
	Files   map[string]string `json:"files"` // member name -> sha256 hex
}

// Record is one line of the local index: enough to find and open a backup
// again, and to show it in the UI. It never holds a secret.
type Record struct {
	ID      string    `json:"id"`
	Created time.Time `json:"created"`
	App     string    `json:"app"`
	Key     string    `json:"key"`    // the storage key written
	Ref     string    `json:"ref"`    // what Open needs
	Size    int64     `json:"size"`   // bytes of the zip
	SHA256  string    `json:"sha256"` // of the whole zip
	// Contents lists the member names the backup holds, for display.
	Contents []string `json:"contents"`
}

// Result reports what a restore did.
type Result struct {
	Record        Record   `json:"record"`
	Restored      []string `json:"restored"`       // files put back
	RestartNeeded bool     `json:"restart_needed"` // always true: the DB reloads at start
}

// Service creates, lists and restores backups for one node.
type Service struct {
	dbPath       string
	settingsPath string
	indexPath    string
	app          string

	// snapshot writes a consistent copy of the camera database to its
	// argument (camdb.DB.Snapshot). checkDB returns an error if the file is
	// not a usable camera database. now and rnd are seams for tests.
	snapshot func(dest string) error
	checkDB  func(path string) error
	now      func() time.Time
	rnd      func() string

	mu sync.Mutex // serialises index writes and whole operations
}

// New builds a Service. dbPath is the camera database, settingsPath the user
// settings file (which need not exist), snapshot and checkDB bridge to camdb.
// The index lives beside the database as aerie-backups.json and is never part
// of a backup, so it survives a restore.
func New(dbPath, settingsPath string, snapshot func(dest string) error, checkDB func(path string) error, app string) *Service {
	return &Service{
		dbPath:       dbPath,
		settingsPath: settingsPath,
		indexPath:    filepath.Join(filepath.Dir(dbPath), "aerie-backups.json"),
		app:          app,
		snapshot:     snapshot,
		checkDB:      checkDB,
		now:          time.Now,
		rnd:          randHex,
	}
}

func randHex() string {
	var b [6]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

// Create snapshots the configuration, zips it, uploads the zip and records it
// in the index. The new Record is returned.
func (s *Service) Create(ctx context.Context, store Store) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if store == nil {
		return Record{}, errors.New("no storage backend is configured")
	}

	// Work beside the database, which is on writable storage. The system
	// temp dir may be unavailable, for example in a read-only container.
	tmp, err := os.MkdirTemp(filepath.Dir(s.dbPath), "aerie-backup-*")
	if err != nil {
		return Record{}, err
	}
	defer os.RemoveAll(tmp)

	// A consistent copy of the database, taken even while it is in use.
	snap := filepath.Join(tmp, dbName)
	if err := s.snapshot(snap); err != nil {
		return Record{}, fmt.Errorf("snapshot the database: %w", err)
	}

	members := map[string][]byte{}
	if b, err := os.ReadFile(snap); err != nil {
		return Record{}, err
	} else {
		members[dbName] = b
	}
	// The settings file is optional: a node may never have written one.
	if b, err := os.ReadFile(s.settingsPath); err == nil {
		members[settingsName] = b
	} else if !errors.Is(err, os.ErrNotExist) {
		return Record{}, err
	}
	// Retention and storage settings live on the backend. Include them when
	// they are there; a backend that has never saved them returns nil.
	if b, err := store.LoadSettings(ctx); err != nil {
		return Record{}, fmt.Errorf("read retention settings: %w", err)
	} else if len(b) > 0 {
		members[retentionName] = b
	}

	zipPath := filepath.Join(tmp, "backup.zip")
	created := s.now().UTC()
	if err := writeZip(zipPath, members, Manifest{
		Format: formatVersion, Created: created, App: s.app, Files: sums(members),
	}); err != nil {
		return Record{}, err
	}

	zb, err := os.ReadFile(zipPath)
	if err != nil {
		return Record{}, err
	}
	sum := sha256.Sum256(zb)
	id := created.Format("20060102T150405Z") + "-" + s.rnd()
	key := "aerie-backups/" + id + ".zip"

	f, err := os.Open(zipPath)
	if err != nil {
		return Record{}, err
	}
	defer f.Close()
	ref, err := store.PutRef(ctx, key, f, int64(len(zb)), map[string]string{"kind": "aerie-backup"})
	if err != nil {
		return Record{}, fmt.Errorf("upload the backup: %w", err)
	}

	contents := memberNames(members)
	rec := Record{ID: id, Created: created, App: s.app, Key: key, Ref: ref,
		Size: int64(len(zb)), SHA256: hex.EncodeToString(sum[:]), Contents: contents}
	if err := s.append(rec); err != nil {
		// The upload succeeded but we could not record it; delete the orphan
		// so a half-done backup does not linger in storage.
		_ = store.Delete(ctx, ref)
		return Record{}, err
	}
	return rec, nil
}

// List returns the backups newest first.
func (s *Service) List() ([]Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	recs, err := s.index()
	if err != nil {
		return nil, err
	}
	sort.Slice(recs, func(i, j int) bool { return recs[i].Created.After(recs[j].Created) })
	return recs, nil
}

// Delete removes a backup from storage and the index. Removing one that is
// already gone from storage still clears the index entry.
func (s *Service) Delete(ctx context.Context, store Store, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	recs, err := s.index()
	if err != nil {
		return err
	}
	kept := recs[:0:0]
	var found *Record
	for _, r := range recs {
		if r.ID == id {
			r := r
			found = &r
			continue
		}
		kept = append(kept, r)
	}
	if found == nil {
		return ErrNotFound
	}
	if store != nil {
		if err := store.Delete(ctx, found.Ref); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("delete from storage: %w", err)
		}
	}
	return s.save(kept)
}

// Restore downloads a backup, checks it thoroughly, and only then puts the
// files back. The live database file is replaced atomically; because the
// running node keeps the old file open, the restored database takes effect at
// the next restart (Result.RestartNeeded). A copy of each replaced file is
// kept alongside it with a .pre-restore suffix.
func (s *Service) Restore(ctx context.Context, store Store, id string) (Result, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if store == nil {
		return Result{}, errors.New("no storage backend is configured")
	}
	recs, err := s.index()
	if err != nil {
		return Result{}, err
	}
	var rec *Record
	for i := range recs {
		if recs[i].ID == id {
			rec = &recs[i]
			break
		}
	}
	if rec == nil {
		return Result{}, ErrNotFound
	}

	// Beside the database, for the same reason as in Create.
	tmp, err := os.MkdirTemp(filepath.Dir(s.dbPath), "aerie-restore-*")
	if err != nil {
		return Result{}, err
	}
	defer os.RemoveAll(tmp)

	members, err := s.fetch(ctx, store, *rec, tmp)
	if err != nil {
		return Result{}, err
	}

	// Stage every file and validate the database before touching anything
	// live, so a bad backup cannot leave a half-restored node.
	stagedDB := members[dbName] // path on disk, in tmp
	if stagedDB == "" {
		return Result{}, fmt.Errorf("%w: no database in the backup", ErrCorrupt)
	}
	if err := s.checkDB(stagedDB); err != nil {
		return Result{}, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}

	var restored []string
	// The database, then the settings file: each staged, then swapped in.
	undo, err := swapIn(stagedDB, s.dbPath)
	if err != nil {
		return Result{}, err
	}
	restored = append(restored, dbName)

	if staged := members[settingsName]; staged != "" {
		if _, err := swapIn(staged, s.settingsPath); err != nil {
			undo() // put the database back; nothing has really changed
			return Result{}, fmt.Errorf("restore settings: %w", err)
		}
		restored = append(restored, settingsName)
	}

	// Retention and storage settings go back to the backend. A failure here
	// is reported but does not undo the files already restored.
	if b, ok := memberBytes(members, retentionName); ok {
		if err := store.SaveSettings(ctx, b); err != nil {
			return Result{}, fmt.Errorf("the files were restored, but writing retention settings to storage failed: %w", err)
		}
		restored = append(restored, retentionName)
	}

	return Result{Record: *rec, Restored: restored, RestartNeeded: true}, nil
}

// fetch downloads the zip for rec into dir, verifies the whole-zip checksum
// and every member checksum against the manifest, rejects any unexpected or
// unsafe member name, and returns a map of member name to the path it was
// written to in dir.
func (s *Service) fetch(ctx context.Context, store Store, rec Record, dir string) (map[string]string, error) {
	rc, err := store.Open(ctx, rec.Ref)
	if err != nil {
		return nil, fmt.Errorf("download the backup: %w", err)
	}
	defer rc.Close()
	zb, err := io.ReadAll(rc)
	if err != nil {
		return nil, err
	}
	if sum := sha256.Sum256(zb); hex.EncodeToString(sum[:]) != rec.SHA256 {
		return nil, fmt.Errorf("%w: the downloaded file does not match its checksum", ErrCorrupt)
	}

	zr, err := zip.NewReader(bytesReaderAt(zb), int64(len(zb)))
	if err != nil {
		return nil, fmt.Errorf("%w: not a readable zip: %v", ErrCorrupt, err)
	}
	raw := map[string][]byte{}
	for _, f := range zr.File {
		if !allowedName(f.Name) {
			return nil, fmt.Errorf("%w: unexpected entry %q", ErrCorrupt, f.Name)
		}
		b, err := readZipFile(f)
		if err != nil {
			return nil, fmt.Errorf("%w: %v", ErrCorrupt, err)
		}
		raw[f.Name] = b
	}
	mb, ok := raw[manifestName]
	if !ok {
		return nil, fmt.Errorf("%w: no manifest", ErrCorrupt)
	}
	var man Manifest
	if err := json.Unmarshal(mb, &man); err != nil {
		return nil, fmt.Errorf("%w: unreadable manifest: %v", ErrCorrupt, err)
	}
	for name, want := range man.Files {
		b, ok := raw[name]
		if !ok {
			return nil, fmt.Errorf("%w: manifest lists missing member %q", ErrCorrupt, name)
		}
		if got := sha256.Sum256(b); hex.EncodeToString(got[:]) != want {
			return nil, fmt.Errorf("%w: member %q failed its checksum", ErrCorrupt, name)
		}
	}

	out := map[string]string{}
	for name, b := range raw {
		if name == manifestName {
			continue
		}
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, b, 0o600); err != nil {
			return nil, err
		}
		out[name] = p
	}
	return out, nil
}

// append adds one record to the index.
func (s *Service) append(rec Record) error {
	recs, err := s.index()
	if err != nil {
		return err
	}
	return s.save(append(recs, rec))
}

// index reads the local index, treating a missing file as empty.
func (s *Service) index() ([]Record, error) {
	b, err := os.ReadFile(s.indexPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var recs []Record
	if err := json.Unmarshal(b, &recs); err != nil {
		return nil, fmt.Errorf("the backup index is unreadable: %w", err)
	}
	return recs, nil
}

// save writes the index atomically.
func (s *Service) save(recs []Record) error {
	b, err := json.MarshalIndent(recs, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.indexPath + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.indexPath)
}
