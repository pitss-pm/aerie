package upload

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"strings"
	"time"

	"aerie/internal/config"
)

// diskReserve is never used up, so that a disk the system also needs keeps
// working.
const diskReserve = 1 << 30

const (
	diskIDFile       = "_aerie/disk-id"
	diskSettingsFile = "_aerie/settings.json"
)

// diskSink keeps recordings in a folder. It opens the folder for every
// operation: disks come and go.
type diskSink struct {
	cfg    config.DiskConfig
	prefix string
}

func newDisk(c config.DiskConfig, prefix string) *diskSink {
	return &diskSink{cfg: c, prefix: strings.Trim(prefix, "/")}
}

func (d *diskSink) Name() string { return "disk:" + d.cfg.Path }

// open confines everything that follows to the folder.
func (d *diskSink) open() (*os.Root, error) {
	r, err := os.OpenRoot(d.cfg.Path)
	if err != nil {
		return nil, fmt.Errorf("disk: %w", err)
	}
	if d.cfg.ID != "" {
		b, err := r.ReadFile(diskIDFile)
		if err != nil || strings.TrimSpace(string(b)) != d.cfg.ID {
			r.Close()
			return nil, fmt.Errorf("disk: %s is not the disk that was chosen; is it mounted?", d.cfg.Path)
		}
	}
	return r, nil
}

// PrepareDisk makes a folder ready for recordings and returns its ID.
func PrepareDisk(folder string) (string, error) {
	r, err := os.OpenRoot(folder)
	if err != nil {
		return "", err
	}
	defer r.Close()
	if b, err := r.ReadFile(diskIDFile); err == nil && len(bytes.TrimSpace(b)) > 0 {
		return string(bytes.TrimSpace(b)), nil
	}
	if err := r.MkdirAll(path.Dir(diskIDFile), 0o755); err != nil {
		return "", err
	}
	id := rand.Text()
	return id, writeFile(r, diskIDFile, strings.NewReader(id+"\n"))
}

// writeFile leaves either the whole file or none.
func writeFile(r *os.Root, name string, data io.Reader) error {
	tmp := name + ".part"
	f, err := r.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, data)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = r.Rename(tmp, name)
	}
	if err != nil {
		r.Remove(tmp)
	}
	return err
}

func (d *diskSink) Put(ctx context.Context, key string, data io.Reader, size int64, meta map[string]string) error {
	_, err := d.PutRef(ctx, key, data, size, meta)
	return err
}

func (d *diskSink) PutRef(_ context.Context, key string, data io.Reader, size int64, _ map[string]string) (string, error) {
	r, err := d.open()
	if err != nil {
		return "", err
	}
	defer r.Close()
	if _, free, err := DiskSpace(d.cfg.Path); err == nil && free-size < diskReserve {
		return "", fmt.Errorf("disk: %s is full", d.cfg.Path)
	}
	if err := r.MkdirAll(path.Dir(key), 0o755); err != nil {
		return "", err
	}
	return key, writeFile(r, key, data)
}

// List walks camera/YYYY/MM/DD/HH.
func (d *diskSink) List(ctx context.Context, from time.Time, page func([]Object) error) error {
	r, err := d.open()
	if err != nil {
		return err
	}
	defer r.Close()
	root := "."
	if d.prefix != "" {
		root = d.prefix
	}
	oldest := ""
	if !from.IsZero() {
		oldest = from.UTC().Format("2006/01/02/15")
	}
	var out []Object
	err = fs.WalkDir(r.FS(), root, func(name string, e fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil // nothing stored yet, or deleted meanwhile
			}
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if e.IsDir() {
			rel := strings.TrimPrefix(strings.TrimPrefix(name, d.prefix), "/")
			// Skip what cannot hold anything new.
			if _, when, ok := strings.Cut(rel, "/"); ok && oldest != "" && when < oldest[:min(len(when), len(oldest))] {
				return fs.SkipDir
			}
			return nil
		}
		cam, start, ok := ParseKey(d.prefix, name)
		if !ok {
			return nil
		}
		info, err := e.Info()
		if err != nil {
			return nil
		}
		motion, analysed := keyMotion(name)
		if out = append(out, Object{Camera: cam, Start: start, End: keyEnd(name, start), Size: info.Size(), Ref: name, Motion: motion, Analysed: analysed}); len(out) == 1000 {
			err := page(out)
			out = nil
			return err
		}
		return nil
	})
	if err != nil {
		return err
	}
	return page(out)
}

// file keeps its folder open for as long as it is read.
type file struct {
	*os.File
	root *os.Root
}

func (f file) Close() error {
	defer f.root.Close()
	return f.File.Close()
}

func (d *diskSink) Open(_ context.Context, ref string) (io.ReadCloser, error) {
	r, err := d.open()
	if err != nil {
		return nil, err
	}
	f, err := r.Open(ref)
	if err != nil {
		r.Close()
		return nil, err
	}
	return file{f, r}, nil
}

func (d *diskSink) Delete(_ context.Context, ref string) error {
	if _, _, ok := ParseKey(d.prefix, ref); !ok {
		return fmt.Errorf("disk: %q is not a recording", ref)
	}
	r, err := d.open()
	if err != nil {
		return err
	}
	defer r.Close()
	if err := r.Remove(ref); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	// Folders go once they are empty; removing one that is not just fails.
	// The newest may be about to get a recording, which makes it again.
	for dir := path.Dir(ref); dir != "." && dir != d.prefix; dir = path.Dir(dir) {
		if r.Remove(dir) != nil {
			break
		}
	}
	return nil
}

func (d *diskSink) Quota(context.Context) (total, used int64, err error) {
	total, free, err := DiskSpace(d.cfg.Path)
	return total, total - free, err
}

func (d *diskSink) LoadSettings(context.Context) ([]byte, error) {
	r, err := d.open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	b, err := r.ReadFile(diskSettingsFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return b, err
}

func (d *diskSink) SaveSettings(_ context.Context, b []byte) error {
	r, err := d.open()
	if err != nil {
		return err
	}
	defer r.Close()
	if err := r.MkdirAll(path.Dir(diskSettingsFile), 0o755); err != nil {
		return err
	}
	return writeFile(r, diskSettingsFile, bytes.NewReader(b))
}

// Check tries a storage without keeping anything of value in it.
func Check(ctx context.Context, cfg config.StorageConfig) error {
	s, err := NewSink(cfg)
	if err != nil {
		return err
	}
	key := path.Join(strings.Trim(cfg.Prefix, "/"), "_aerie", "check.txt")
	const note = "Aerie can write here.\n"
	if l, ok := s.(Library); ok {
		if err := l.List(ctx, time.Now(), func([]Object) error { return nil }); err != nil {
			return err
		}
		if _, isDrive := s.(*gDrive); isDrive {
			return nil // a file of this name would pile up there
		}
	}
	return s.Put(ctx, key, strings.NewReader(note), int64(len(note)), map[string]string{})
}
