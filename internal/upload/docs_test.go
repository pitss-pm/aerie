package upload

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"net/http"
	"testing"
)

// failingReader gives a few bytes and then fails.
type failingReader struct{ err error }

func (r failingReader) Read(p []byte) (int, error) { return copy(p, "part"), r.err }

func TestReadDoc(t *testing.T) {
	const limit = 8
	full := []byte("12345678")
	if b, err := readDoc(bytes.NewReader(full), limit); err != nil || !bytes.Equal(b, full) {
		t.Fatalf("at the limit: %q, %v", b, err)
	}
	if b, err := readDoc(bytes.NewReader([]byte("123456789")), limit); err == nil || b != nil {
		t.Fatalf("over the limit: %q, %v", b, err)
	}
	want := errors.New("read failed")
	if b, err := readDoc(failingReader{want}, 100); b != nil || !errors.Is(err, want) {
		t.Fatalf("reader error: %q, %v", b, err)
	}
}

// A document past the old 64 MiB limit comes back whole, not cut off.
func TestGDriveLoadDocLarge(t *testing.T) {
	doc := bytes.Repeat([]byte("0123456789abcdef"), (65<<20)/16)
	f := newFake(t, func(w http.ResponseWriter, r *http.Request, _ string) bool {
		switch r.Method + " " + r.URL.Path {
		case "GET /drive/v3/files":
			io.WriteString(w, `{"files":[{"id":"d"}]}`)
		case "GET /drive/v3/files/d":
			w.Write(doc)
		default:
			return false
		}
		return true
	})
	s := newGDrive(testCreds)
	s.api, s.auth.url = f.URL, f.URL+"/token"
	got, err := s.LoadDoc(context.Background(), "events.json")
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(doc) || sha256.Sum256(got) != sha256.Sum256(doc) {
		t.Fatalf("got %d bytes, want %d", len(got), len(doc))
	}
}
