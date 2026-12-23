package backup

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"sort"
)

// writeZip writes members plus the manifest to a new zip at path. The manifest
// is written last so its own bytes are never part of the sums it records.
func writeZip(path string, members map[string][]byte, man Manifest) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	w := zip.NewWriter(f)
	add := func(name string, b []byte) error {
		fw, err := w.Create(name)
		if err != nil {
			return err
		}
		_, err = fw.Write(b)
		return err
	}
	for _, name := range memberNames(members) {
		if err := add(name, members[name]); err != nil {
			w.Close()
			f.Close()
			return err
		}
	}
	mb, err := json.MarshalIndent(man, "", "  ")
	if err == nil {
		err = add(manifestName, mb)
	}
	if err != nil {
		w.Close()
		f.Close()
		return err
	}
	if err := w.Close(); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// sums returns the sha256 of each member, as hex.
func sums(members map[string][]byte) map[string]string {
	out := make(map[string]string, len(members))
	for name, b := range members {
		s := sha256.Sum256(b)
		out[name] = hex.EncodeToString(s[:])
	}
	return out
}

// memberNames returns the member names in a stable order.
func memberNames(members map[string][]byte) []string {
	names := make([]string, 0, len(members))
	for name := range members {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// allowedName reports whether a zip entry is one of the members a backup may
// hold. Anything else — including a name with a path separator or "..", which
// is how a crafted archive would try to escape — is refused.
func allowedName(name string) bool {
	switch name {
	case manifestName, dbName, settingsName, retentionName:
		return true
	default:
		return false
	}
}

// readZipFile reads one entry whole.
func readZipFile(f *zip.File) ([]byte, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(rc)
}

// bytesReaderAt adapts a byte slice to the io.ReaderAt that zip.NewReader needs.
func bytesReaderAt(b []byte) *bytes.Reader { return bytes.NewReader(b) }

// memberBytes reads a staged member's bytes, given the name->path map fetch
// returned. ok is false when the backup did not hold that member.
func memberBytes(members map[string]string, name string) ([]byte, bool) {
	p, ok := members[name]
	if !ok {
		return nil, false
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return nil, false
	}
	return b, true
}

// swapIn replaces dest with the file staged at src, atomically. It first
// writes the new bytes to a temporary file in dest's own directory (so the
// final rename is on one filesystem and cannot half-write), keeps the old dest
// as dest+".pre-restore", then renames the temporary over dest. The returned
// undo restores the previous state.
func swapIn(src, dest string) (undo func(), err error) {
	data, err := os.ReadFile(src)
	if err != nil {
		return nil, err
	}
	tmp := dest + ".restoring"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return nil, err
	}
	pre := dest + ".pre-restore"
	existed := false
	if old, err := os.ReadFile(dest); err == nil {
		existed = true
		if err := os.WriteFile(pre, old, 0o600); err != nil {
			os.Remove(tmp)
			return nil, err
		}
	} else if !os.IsNotExist(err) {
		os.Remove(tmp)
		return nil, err
	}
	if err := os.Rename(tmp, dest); err != nil {
		os.Remove(tmp)
		return nil, err
	}
	return func() {
		if existed {
			if b, err := os.ReadFile(pre); err == nil {
				os.WriteFile(dest, b, 0o600)
			}
		} else {
			os.Remove(dest)
		}
	}, nil
}
