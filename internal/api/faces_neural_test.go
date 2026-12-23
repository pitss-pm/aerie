package api

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/faces"
	"aerie/internal/node"
)

// newFacesFixtureAt is the faces fixture with a detector at url, so the
// enroll route can use face models.
func newFacesFixtureAt(t *testing.T, url string) *facesFixture {
	t.Helper()
	file := filepath.Join(t.TempDir(), "settings.yml")
	cfg, err := config.Parse([]byte("node: {id: n, settings_file: " + file + ", detector: {url: \"" + url + "\"}}\napi: {token: s3cret}\n" +
		"pool: {cameras: {yard: {url: \"rtsp://x/1\", motion: {enabled: true}}, door: {url: \"rtsp://x/2\", motion: {enabled: true}}}}\n"))
	if err != nil {
		t.Fatal(err)
	}
	n, err := node.New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(slog.New(slog.DiscardHandler))
	raw, err := os.ReadFile("../faces/testdata/sample.jpg")
	if err != nil {
		t.Fatal(err)
	}
	img, err := faces.DecodeImage(raw)
	if err != nil {
		t.Fatal(err)
	}
	gray, w, h := faces.GrayOf(img)
	return &facesFixture{t: t, n: n, h: s.Handler(), raw: raw, gray: gray, w: w, hgt: h}
}

// modelEmbedding is a 256 value fingerprint; modelEmbeddingJSON writes it as
// the detector does.
func modelEmbedding() []float32 {
	e := make([]float32, detect.FaceEmbedSize)
	e[0], e[1] = 7, 1
	return e
}

func modelEmbeddingJSON(e []float32) string {
	vals := make([]string, len(e))
	for i, v := range e {
		vals[i] = strconv.FormatFloat(float64(v), 'g', -1, 32)
	}
	return "[" + strings.Join(vals, ",") + "]"
}

// The enroll route uses the detector's face models when it has them: the
// stored anchor is the model's embedding, not the cascade's.
func TestEnrollAPIUsesFaceModels(t *testing.T) {
	emb := modelEmbedding()
	var calls atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != http.MethodPost || r.URL.Path != "/faces" {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		io.WriteString(rw, `{"faces":[{"score":0.9,"box":[0.1,0.1,0.5,0.5],"embedding":`+modelEmbeddingJSON(emb)+`}]}`)
	}))
	defer srv.Close()
	f := newFacesFixtureAt(t, srv.URL)

	dataURL := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(f.raw)
	body, _ := json.Marshal(map[string]string{"name": "Alice", "image": dataURL})
	w := f.do("POST", "/api/aerie/faces", string(body))
	if w.Code != http.StatusOK {
		t.Fatalf("enroll: %d %s", w.Code, w.Body.String())
	}
	if calls.Load() != 1 {
		t.Fatalf("detector calls = %d, want 1", calls.Load())
	}
	person := decodeMap(t, w.Body.Bytes())["person"].(map[string]any)
	id := person["id"].(string)

	// The anchor is the model's embedding: the same embedding matches the
	// enrolled person. A built-in anchor would not, as its length differs.
	m := f.n.FaceLibrary().Recognize("yard", "e1", time.Now(), []faces.FaceInput{{Embedding: emb}}, 0.99)
	if len(m) != 1 || m[0].PersonID != id || !m[0].Known || m[0].Name != "Alice" {
		t.Fatalf("enrolled embedding not used: %+v (person %s)", m, id)
	}
}

// Enrolling falls back to the cascade when the detector has no face models,
// and fails when the models are there but the detector errors.
func TestEnrollAPIWithoutOrWithBrokenFaceModels(t *testing.T) {
	for _, c := range []struct {
		name   string
		status int
		want   int
	}{
		{"no face model", http.StatusNotFound, http.StatusOK},
		{"busy", http.StatusInternalServerError, http.StatusBadRequest},
	} {
		t.Run(c.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
				rw.WriteHeader(c.status)
				io.WriteString(rw, "nope")
			}))
			defer srv.Close()
			f := newFacesFixtureAt(t, srv.URL)

			dataURL := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(f.raw)
			body, _ := json.Marshal(map[string]string{"name": "Alice", "image": dataURL})
			w := f.do("POST", "/api/aerie/faces", string(body))
			if w.Code != c.want {
				t.Fatalf("enroll: %d %s, want %d", w.Code, w.Body.String(), c.want)
			}
		})
	}
}
