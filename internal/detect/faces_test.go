package detect

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// faceEmbedding is a fingerprint of n values that starts with marker, so two
// answers can be told apart.
func faceEmbedding(n int, marker float32) []float32 {
	e := make([]float32, n)
	for i := range e {
		e[i] = marker + float32(i)/float32(n)
	}
	return e
}

func facesAnswer(faces ...map[string]any) string {
	b, err := json.Marshal(map[string]any{"faces": faces})
	if err != nil {
		panic(err)
	}
	return string(b)
}

// Faces sends the picture with its size and maps the detector's normalized
// boxes to pixels, clamping the ones that reach outside and dropping faces
// with an empty box or an embedding that is not the model's size.
func TestRemoteFaces(t *testing.T) {
	const w, h = 640, 480
	bgr := make([]byte, w*h*3)
	for i := range bgr {
		bgr[i] = byte(i % 251)
	}
	first := faceEmbedding(FaceEmbedSize, 0.5)
	second := faceEmbedding(FaceEmbedSize, 0.25)
	body := facesAnswer(
		map[string]any{"score": 0.9, "box": [4]float64{0.1, 0.2, 0.5, 0.6}, "embedding": first},
		map[string]any{"score": 0.8, "box": [4]float64{-0.5, 0.2, 1.5, 1.5}, "embedding": second},
		map[string]any{"score": 0.7, "box": [4]float64{0.1, 0.1, 0.5, 0.5}, "embedding": faceEmbedding(FaceEmbedSize-1, 0.5)},
		map[string]any{"score": 0.6, "box": [4]float64{0.5, 0.5, 0.5, 0.9}, "embedding": faceEmbedding(FaceEmbedSize, 0.5)},
		map[string]any{"score": 0.5, "box": [4]float64{0.1, 0.1, 0.5, 0.5}, "embedding": faceEmbedding(FaceEmbedSize+1, 0.5)},
	)
	var sent []byte
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/faces" {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		if q := r.URL.Query(); q.Get("w") != strconv.Itoa(w) || q.Get("h") != strconv.Itoa(h) {
			t.Errorf("size %q", r.URL.RawQuery)
		}
		if ct := r.Header.Get("Content-Type"); ct != "application/octet-stream" {
			t.Errorf("content type %q", ct)
		}
		sent, _ = io.ReadAll(r.Body)
		io.WriteString(rw, body)
	}))
	defer srv.Close()

	got, err := NewRemote(srv.URL+"/").Faces(context.Background(), bgr, w, h)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(sent, bgr) {
		t.Fatalf("sent %d bytes, want the %dx%d picture", len(sent), w, h)
	}
	want := []Box{{64, 96, 320, 288}, {0, 96, 640, 480}}
	if len(got) != len(want) {
		t.Fatalf("faces = %+v, want %d", got, len(want))
	}
	for i := range want {
		if got[i].Box != want[i] {
			t.Fatalf("face %d box = %+v, want %+v", i, got[i].Box, want[i])
		}
	}
	if got[0].Score != 0.9 || got[1].Score != 0.8 {
		t.Fatalf("scores = %v %v", got[0].Score, got[1].Score)
	}
	if len(got[0].Embedding) != FaceEmbedSize || got[0].Embedding[0] != first[0] || got[0].Embedding[1] != first[1] {
		t.Fatalf("first embedding = %v", got[0].Embedding[:2])
	}
	if len(got[1].Embedding) != FaceEmbedSize || got[1].Embedding[0] != second[0] {
		t.Fatalf("second embedding = %v", got[1].Embedding[:2])
	}
}

// A detector that answers with no faces is not an error.
func TestRemoteFacesEmpty(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		io.WriteString(rw, `{"faces":[]}`)
	}))
	defer srv.Close()
	got, err := NewRemote(srv.URL).Faces(context.Background(), make([]byte, 3), 1, 1)
	if err != nil || len(got) != 0 {
		t.Fatalf("faces = %+v, err = %v", got, err)
	}
}

// A picture whose size does not match its bytes is rejected before anything
// is sent.
func TestRemoteFacesBadPicture(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		calls++
		io.WriteString(rw, `{"faces":[]}`)
	}))
	defer srv.Close()
	r := NewRemote(srv.URL)
	for _, c := range []struct {
		name string
		bgr  []byte
		w, h int
	}{
		{"zero width", make([]byte, 30), 0, 10},
		{"negative height", make([]byte, 30), 10, -3},
		{"short", make([]byte, 10*10*3-1), 10, 10},
		{"long", make([]byte, 10*10*3+1), 10, 10},
	} {
		t.Run(c.name, func(t *testing.T) {
			if _, err := r.Faces(context.Background(), c.bgr, c.w, c.h); err == nil {
				t.Fatal("a bad picture was accepted")
			}
		})
	}
	if calls != 0 {
		t.Fatalf("bad pictures were sent: %d calls", calls)
	}
}

// A detector without the face models answers 400 or 404 and means
// ErrNoFaceModel; anything else is an ordinary error.
func TestRemoteFacesErrors(t *testing.T) {
	serve := func(t *testing.T, status int, body string) *Remote {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
			rw.WriteHeader(status)
			io.WriteString(rw, body)
		}))
		t.Cleanup(srv.Close)
		return NewRemote(srv.URL)
	}
	call := func(r *Remote) error {
		_, err := r.Faces(context.Background(), make([]byte, 3), 1, 1)
		return err
	}

	for _, status := range []int{http.StatusBadRequest, http.StatusNotFound} {
		if err := call(serve(t, status, "no face model")); !errors.Is(err, ErrNoFaceModel) {
			t.Errorf("%d: err = %v, want ErrNoFaceModel", status, err)
		}
	}
	for _, status := range []int{http.StatusInternalServerError, http.StatusServiceUnavailable} {
		err := call(serve(t, status, "busy"))
		if err == nil || errors.Is(err, ErrNoFaceModel) || !strings.Contains(err.Error(), strconv.Itoa(status)) {
			t.Errorf("%d: err = %v, want another error with the status", status, err)
		}
	}
	if err := call(serve(t, http.StatusOK, `{"faces":`)); err == nil {
		t.Error("a broken answer was accepted")
	}

	// A closed detector is an error, not a missing model.
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	url := srv.URL
	srv.Close()
	if err := call(NewRemote(url)); err == nil || errors.Is(err, ErrNoFaceModel) {
		t.Errorf("closed detector: err = %v", err)
	}
}
