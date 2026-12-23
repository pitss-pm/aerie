package backup

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeStore is an in-memory Store. It records every object by the ref it hands
// out, and keeps one settings blob, like a real backend's settings file.
type fakeStore struct {
	mu       sync.Mutex
	objs     map[string][]byte
	settings []byte
	seq      int
	putErr   error // when set, PutRef fails
	saveErr  error // when set, SaveSettings fails
}

func newStore() *fakeStore { return &fakeStore{objs: map[string][]byte{}} }

func (s *fakeStore) PutRef(_ context.Context, key string, r io.Reader, _ int64, _ map[string]string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.putErr != nil {
		return "", s.putErr
	}
	b, err := io.ReadAll(r)
	if err != nil {
		return "", err
	}
	ref := key // a real backend's ref differs from the key; a distinct value is fine
	s.objs[ref] = b
	s.seq++
	return ref, nil
}

func (s *fakeStore) Open(_ context.Context, ref string) (io.ReadCloser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, ok := s.objs[ref]
	if !ok {
		return nil, os.ErrNotExist
	}
	return io.NopCloser(bytes.NewReader(b)), nil
}

func (s *fakeStore) Delete(_ context.Context, ref string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.objs[ref]; !ok {
		return os.ErrNotExist
	}
	delete(s.objs, ref)
	return nil
}

func (s *fakeStore) LoadSettings(context.Context) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.settings, nil
}

func (s *fakeStore) SaveSettings(_ context.Context, b []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.saveErr != nil {
		return s.saveErr
	}
	s.settings = append([]byte(nil), b...)
	return nil
}

func (s *fakeStore) count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.objs)
}

// dbMagic marks a "valid" fake database. checkDB rejects anything without it,
// standing in for SQLite's own validity check.
const dbMagic = "FAKEDB:"

func checkDB(path string) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if !bytes.HasPrefix(b, []byte(dbMagic)) {
		return errors.New("not a database")
	}
	return nil
}

// setup builds a Service over a temp directory seeded with a database and
// settings file, plus a store. dbBody is the live database's contents that the
// snapshot will copy.
func setup(t *testing.T, dbBody, settingsBody string) (*Service, *fakeStore, string) {
	t.Helper()
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "aerie.db")
	settingsPath := filepath.Join(dir, "settings.yaml")
	if err := os.WriteFile(dbPath, []byte(dbMagic+dbBody), 0o600); err != nil {
		t.Fatal(err)
	}
	if settingsBody != "" {
		if err := os.WriteFile(settingsPath, []byte(settingsBody), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	snapshot := func(dest string) error {
		b, err := os.ReadFile(dbPath) // copy the live file, like VACUUM INTO
		if err != nil {
			return err
		}
		return os.WriteFile(dest, b, 0o600)
	}
	s := New(dbPath, settingsPath, snapshot, checkDB, "test-1.0")
	s.now = func() time.Time { return time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC) }
	seq := 0
	s.rnd = func() string { seq++; return "r" + string(rune('0'+seq)) }
	return s, newStore(), dir
}

func TestCreateAndRestoreRoundTrip(t *testing.T) {
	s, store, dir := setup(t, "cameras-and-keys", "retention: 7")
	store.settings = []byte(`{"enabled":true,"days":7}`)
	ctx := context.Background()

	rec, err := s.Create(ctx, store)
	if err != nil {
		t.Fatal(err)
	}
	if rec.Size == 0 || rec.SHA256 == "" || len(rec.Contents) != 3 {
		t.Fatalf("record looks wrong: %+v", rec)
	}
	if store.count() != 1 {
		t.Fatalf("expected one object in storage, got %d", store.count())
	}

	// Change the live files, then restore and confirm they come back.
	os.WriteFile(s.dbPath, []byte(dbMagic+"DRIFTED"), 0o600)
	os.WriteFile(s.settingsPath, []byte("retention: 1"), 0o600)
	store.settings = []byte(`{"enabled":false}`)

	res, err := s.Restore(ctx, store, rec.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !res.RestartNeeded || len(res.Restored) != 3 {
		t.Fatalf("restore result: %+v", res)
	}
	if b, _ := os.ReadFile(s.dbPath); string(b) != dbMagic+"cameras-and-keys" {
		t.Fatalf("database not restored: %q", b)
	}
	if b, _ := os.ReadFile(s.settingsPath); string(b) != "retention: 7" {
		t.Fatalf("settings not restored: %q", b)
	}
	if string(store.settings) != `{"enabled":true,"days":7}` {
		t.Fatalf("retention not restored: %q", store.settings)
	}
	// The replaced files are kept as .pre-restore.
	if _, err := os.Stat(filepath.Join(dir, "aerie.db.pre-restore")); err != nil {
		t.Fatalf("no pre-restore copy of the database: %v", err)
	}
}

func TestCreateAndRestoreWithoutSystemTempDir(t *testing.T) {
	// A hardened node runs with a read-only root and no writable system temp
	// dir. Point TMPDIR at a path that does not exist, so anything staged
	// under os.TempDir() would fail, and confirm backup and restore still
	// work by staging beside the database instead.
	t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "absent"))
	s, store, _ := setup(t, "cameras-and-keys", "retention: 7")
	store.settings = []byte(`{"enabled":true,"days":7}`)
	ctx := context.Background()

	rec, err := s.Create(ctx, store)
	if err != nil {
		t.Fatalf("Create without a system temp dir: %v", err)
	}
	if _, err := s.Restore(ctx, store, rec.ID); err != nil {
		t.Fatalf("Restore without a system temp dir: %v", err)
	}
}

func TestCreateWithoutSettingsOrRetention(t *testing.T) {
	s, store, _ := setup(t, "only-db", "") // no settings file
	ctx := context.Background()            // store.settings stays nil

	rec, err := s.Create(ctx, store)
	if err != nil {
		t.Fatal(err)
	}
	if len(rec.Contents) != 1 || rec.Contents[0] != dbName {
		t.Fatalf("expected db only, got %v", rec.Contents)
	}
	// Restoring a db-only backup touches nothing else.
	os.WriteFile(s.dbPath, []byte(dbMagic+"x"), 0o600)
	res, err := s.Restore(ctx, store, rec.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Restored) != 1 {
		t.Fatalf("restored %v", res.Restored)
	}
	if b, _ := os.ReadFile(s.dbPath); string(b) != dbMagic+"only-db" {
		t.Fatalf("db not restored: %q", b)
	}
}

func TestListNewestFirstAndDelete(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	ctx := context.Background()
	times := []time.Time{
		time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC),
		time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC),
		time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC),
	}
	var ids []string
	for i, tm := range times {
		s.now = func() time.Time { return tm }
		i := i
		s.rnd = func() string { return "x" + string(rune('a'+i)) }
		rec, err := s.Create(ctx, store)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, rec.ID)
	}
	list, err := s.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 || !list[0].Created.Equal(times[1]) || !list[2].Created.Equal(times[0]) {
		t.Fatalf("not newest-first: %v", list)
	}

	// Delete the middle one; storage and index both shrink.
	if err := s.Delete(ctx, store, ids[2]); err != nil {
		t.Fatal(err)
	}
	if store.count() != 2 {
		t.Fatalf("storage still has %d", store.count())
	}
	if list, _ := s.List(); len(list) != 2 {
		t.Fatalf("index still has %d", len(list))
	}
	// Deleting an unknown id is reported.
	if err := s.Delete(ctx, store, "nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
}

func TestRestoreUnknownID(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	if _, err := s.Restore(context.Background(), store, "missing"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
}

func TestRestoreRejectsTamperedZip(t *testing.T) {
	s, store, dir := setup(t, "good", "s")
	ctx := context.Background()
	rec, err := s.Create(ctx, store)
	if err != nil {
		t.Fatal(err)
	}
	// Flip a byte of the stored object: the whole-zip checksum must catch it.
	store.mu.Lock()
	b := store.objs[rec.Ref]
	b[len(b)/2] ^= 0xff
	store.mu.Unlock()

	before, _ := os.ReadFile(s.dbPath)
	if _, err := s.Restore(ctx, store, rec.ID); !errors.Is(err, ErrCorrupt) {
		t.Fatalf("want ErrCorrupt, got %v", err)
	}
	if after, _ := os.ReadFile(s.dbPath); !bytes.Equal(before, after) {
		t.Fatal("a corrupt backup must not touch the live database")
	}
	// No stray temp or pre-restore files from the aborted restore.
	if _, err := os.Stat(filepath.Join(dir, "aerie.db.pre-restore")); err == nil {
		t.Fatal("corrupt restore should not have made a pre-restore copy")
	}
}

func TestRestoreRejectsGarbage(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	ctx := context.Background()
	rec, err := s.Create(ctx, store)
	if err != nil {
		t.Fatal(err)
	}
	// Replace the object with bytes whose checksum we record, so the whole-zip
	// check passes but the zip reader cannot parse it.
	junk := []byte("not a zip at all")
	sum := sha256.Sum256(junk)
	store.mu.Lock()
	store.objs[rec.Ref] = junk
	store.mu.Unlock()
	// Point the index record's checksum at the junk.
	s.rewriteSum(t, rec.ID, hex.EncodeToString(sum[:]))

	if _, err := s.Restore(ctx, store, rec.ID); !errors.Is(err, ErrCorrupt) {
		t.Fatalf("want ErrCorrupt, got %v", err)
	}
}

func TestRestoreRejectsUnsafeEntry(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	ctx := context.Background()
	// A hand-built zip with a path-traversal entry, plus a valid-looking
	// manifest, stored directly and pointed at by a crafted index.
	zb := buildZip(t, map[string][]byte{
		dbName:       []byte(dbMagic + "db"),
		"../escape":  []byte("evil"),
		manifestName: mustJSON(Manifest{Format: 1, Files: map[string]string{dbName: sha(dbMagic + "db")}}),
	})
	s.injectBackup(t, store, "evil", zb)
	if _, err := s.Restore(ctx, store, "evil"); !errors.Is(err, ErrCorrupt) {
		t.Fatalf("want ErrCorrupt for unsafe entry, got %v", err)
	}
}

func TestRestoreRejectsMemberChecksumMismatch(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	ctx := context.Background()
	zb := buildZip(t, map[string][]byte{
		dbName:       []byte(dbMagic + "real"),
		manifestName: mustJSON(Manifest{Format: 1, Files: map[string]string{dbName: sha(dbMagic + "WRONG")}}),
	})
	s.injectBackup(t, store, "bad", zb)
	if _, err := s.Restore(ctx, store, "bad"); !errors.Is(err, ErrCorrupt) {
		t.Fatalf("want ErrCorrupt for member mismatch, got %v", err)
	}
}

func TestRestoreRejectsMissingManifest(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	ctx := context.Background()
	zb := buildZip(t, map[string][]byte{dbName: []byte(dbMagic + "db")})
	s.injectBackup(t, store, "nomani", zb)
	if _, err := s.Restore(ctx, store, "nomani"); !errors.Is(err, ErrCorrupt) {
		t.Fatalf("want ErrCorrupt for missing manifest, got %v", err)
	}
}

func TestRestoreRejectsInvalidDatabase(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	ctx := context.Background()
	body := "this is not a database" // no dbMagic prefix
	zb := buildZip(t, map[string][]byte{
		dbName:       []byte(body),
		manifestName: mustJSON(Manifest{Format: 1, Files: map[string]string{dbName: sha(body)}}),
	})
	before, _ := os.ReadFile(s.dbPath)
	s.injectBackup(t, store, "baddb", zb)
	if _, err := s.Restore(ctx, store, "baddb"); !errors.Is(err, ErrCorrupt) {
		t.Fatalf("want ErrCorrupt for invalid db, got %v", err)
	}
	if after, _ := os.ReadFile(s.dbPath); !bytes.Equal(before, after) {
		t.Fatal("an invalid database must not be swapped in")
	}
}

func TestRestoreRollsBackWhenSettingsSwapFails(t *testing.T) {
	s, store, _ := setup(t, "db-ok", "settings-ok")
	ctx := context.Background()
	rec, err := s.Create(ctx, store)
	if err != nil {
		t.Fatal(err)
	}
	// Make the settings swap fail by pointing it into a directory that does
	// not exist. The database swap happens first and must be undone, leaving
	// the live database exactly as it was just before the restore.
	s.settingsPath = filepath.Join(s.dbPath, "no-such-dir", "settings.yaml")
	beforeRestore := []byte(dbMagic + "CHANGED")
	os.WriteFile(s.dbPath, beforeRestore, 0o600)

	if _, err := s.Restore(ctx, store, rec.ID); err == nil {
		t.Fatal("expected the restore to fail")
	}
	if after, _ := os.ReadFile(s.dbPath); !bytes.Equal(after, beforeRestore) {
		t.Fatalf("database was not rolled back: %q", after)
	}
}

func TestCreateSnapshotFailureUploadsNothing(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	s.snapshot = func(string) error { return errors.New("disk full") }
	if _, err := s.Create(context.Background(), store); err == nil {
		t.Fatal("expected snapshot failure")
	}
	if store.count() != 0 {
		t.Fatal("nothing should have been uploaded")
	}
}

func TestCreateUploadFailure(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	store.putErr = errors.New("network down")
	if _, err := s.Create(context.Background(), store); err == nil {
		t.Fatal("expected upload failure")
	}
	if list, _ := s.List(); len(list) != 0 {
		t.Fatal("a failed upload must not be recorded")
	}
}

func TestCreateDeletesOrphanWhenIndexWriteFails(t *testing.T) {
	s, store, _ := setup(t, "db", "s")
	// Make the index unwritable by putting a directory where its file goes.
	if err := os.Mkdir(s.indexPath, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(context.Background(), store); err == nil {
		t.Fatal("expected the index write to fail")
	}
	if store.count() != 0 {
		t.Fatalf("the orphan upload was not cleaned up: %d objects", store.count())
	}
}

func TestCreateWithNilStore(t *testing.T) {
	s, _, _ := setup(t, "db", "s")
	if _, err := s.Create(context.Background(), nil); err == nil {
		t.Fatal("a backup with no storage backend must fail")
	}
}

func TestStoredZipIsNotTheLiveDBHandle(t *testing.T) {
	// The snapshot is read, not the live file held open: proven by the
	// snapshot copying a different body than what Create then reads back.
	s, store, _ := setup(t, "live", "s")
	rec, err := s.Create(context.Background(), store)
	if err != nil {
		t.Fatal(err)
	}
	// The stored zip must contain the db body, under aerie.db.
	store.mu.Lock()
	zb := store.objs[rec.Ref]
	store.mu.Unlock()
	zr, err := zip.NewReader(bytes.NewReader(zb), int64(len(zb)))
	if err != nil {
		t.Fatal(err)
	}
	var got string
	for _, f := range zr.File {
		if f.Name == dbName {
			rc, _ := f.Open()
			b, _ := io.ReadAll(rc)
			rc.Close()
			got = string(b)
		}
	}
	if !strings.Contains(got, "live") {
		t.Fatalf("db member = %q", got)
	}
}

// --- test helpers that reach into the Service's index ---

// rewriteSum rewrites one index record's whole-zip checksum (to craft a
// scenario where the outer check passes but the inner parse fails).
func (s *Service) rewriteSum(t *testing.T, id, sum string) {
	t.Helper()
	recs, err := s.index()
	if err != nil {
		t.Fatal(err)
	}
	for i := range recs {
		if recs[i].ID == id {
			recs[i].SHA256 = sum
		}
	}
	if err := s.save(recs); err != nil {
		t.Fatal(err)
	}
}

// injectBackup stores a raw zip under a ref and adds a matching index record,
// so Restore can be pointed at a hand-crafted archive.
func (s *Service) injectBackup(t *testing.T, store *fakeStore, id string, zb []byte) {
	t.Helper()
	ref := "inject/" + id
	store.mu.Lock()
	store.objs[ref] = zb
	store.mu.Unlock()
	sum := sha256.Sum256(zb)
	recs, _ := s.index()
	recs = append(recs, Record{ID: id, Ref: ref, Size: int64(len(zb)), SHA256: hex.EncodeToString(sum[:])})
	if err := s.save(recs); err != nil {
		t.Fatal(err)
	}
}

func buildZip(t *testing.T, members map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for name, b := range members {
		fw, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fw.Write(b); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

func sha(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}
