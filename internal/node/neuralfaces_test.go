package node

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"aerie/internal/detect"
	"aerie/internal/faces"
)

// faceStub is a detector that answers POST /faces and records what it was
// sent.
type faceStub struct {
	mu     sync.Mutex
	calls  int
	sizes  [][2]int
	bodies [][]byte
	status int
	body   string
}

func (s *faceStub) remote(t *testing.T) *detect.Remote {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		q := r.URL.Query()
		w, _ := strconv.Atoi(q.Get("w"))
		h, _ := strconv.Atoi(q.Get("h"))
		s.mu.Lock()
		s.calls++
		s.sizes = append(s.sizes, [2]int{w, h})
		s.bodies = append(s.bodies, b)
		status, body := s.status, s.body
		s.mu.Unlock()
		if status != 0 {
			rw.WriteHeader(status)
		}
		io.WriteString(rw, body)
	}))
	t.Cleanup(srv.Close)
	return detect.NewRemote(srv.URL + "/")
}

func (s *faceStub) sent() (calls int, sizes [][2]int, bodies [][]byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.calls, append([][2]int(nil), s.sizes...), append([][]byte(nil), s.bodies...)
}

// neuralEmbedding is a fingerprint of the model's size that starts with
// marker, so two answers can be told apart.
func neuralEmbedding(marker float32) []float32 {
	e := make([]float32, detect.FaceEmbedSize)
	e[0], e[1] = marker, 1
	return e
}

// facesJSON builds the detector's answer from score, normalized box and
// embedding.
func facesJSON(found ...[3]any) string {
	parts := make([]string, len(found))
	for i, f := range found {
		vals := make([]string, len(f[2].([]float32)))
		for j, v := range f[2].([]float32) {
			vals[j] = strconv.FormatFloat(float64(v), 'g', -1, 32)
		}
		box := f[1].([4]float64)
		parts[i] = fmt.Sprintf(`{"score":%g,"box":[%g,%g,%g,%g],"embedding":[%s]}`,
			f[0].(float64), box[0], box[1], box[2], box[3], strings.Join(vals, ","))
	}
	return `{"faces":[` + strings.Join(parts, ",") + `]}`
}

// patternFrame is a deterministic, detailed picture, so a crop of it depends
// on exactly where the crop was cut.
func patternFrame(w, h int) detect.Frame {
	f := detect.Frame{W: w, H: h, Y: make([]byte, w*h)}
	for y := range h {
		for x := range w {
			f.Y[y*w+x] = byte((x*7 + y*13) % 251)
		}
	}
	return f
}

// testPicture is a deterministic colour picture, kept in memory.
func testPicture(w, h int) image.Image {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.RGBA{R: byte(x % 253), G: byte(y % 251), B: byte((x + y) % 249), A: 255})
		}
	}
	return img
}

// The detector sees the crop of the box, and its normalized boxes are mapped
// back into the pixels of the whole picture.
func TestNeuralFacesMapsBoxesBack(t *testing.T) {
	n := testNodeWith(t, "")
	f := patternFrame(400, 300)
	box := detect.Box{X1: 100, Y1: 50, X2: 300, Y2: 250}
	emb := neuralEmbedding(3)
	stub := &faceStub{body: facesJSON([3]any{0.9, [4]float64{0.1, 0.2, 0.5, 0.6}, emb})}
	n.detector = stub.remote(t)

	got, ok := n.neuralFaces(f, box, 0)
	if !ok || len(got) != 1 {
		t.Fatalf("faces = %+v, ok = %v", got, ok)
	}
	if !reflect.DeepEqual(got[0].Embedding, faces.Descriptor(emb)) {
		t.Fatalf("embedding = %v", got[0].Embedding[:2])
	}
	// The box 0.1..0.6 of the 200x200 crop back in the frame.
	want := faces.Box{X1: 120, Y1: 90, X2: 200, Y2: 170}
	if wantThumb := faces.ThumbnailGray(f.Y, f.W, f.H, want, faces.ThumbnailSize); !bytes.Equal(got[0].Thumbnail, wantThumb) {
		t.Fatalf("thumbnail is not of the mapped box %+v", want)
	}

	calls, sizes, bodies := stub.sent()
	if calls != 1 || sizes[0] != [2]int{200, 200} {
		t.Fatalf("detector calls = %d, sizes = %v", calls, sizes)
	}
	if wantCrop := detect.Crop(f, box, 200, 200); !bytes.Equal(bodies[0], wantCrop) {
		t.Fatalf("sent %d bytes, want the crop of %+v (%d bytes)", len(bodies[0]), box, len(wantCrop))
	}
}

// A crop longer than 1280 is scaled down for the model, keeping its shape.
func TestNeuralFacesDownscalesLargeCrop(t *testing.T) {
	for _, c := range []struct {
		w, h, sw, sh int
	}{
		{1600, 800, 1280, 640},
		{2000, 500, 1280, 320},
		{1280, 720, 1280, 720}, // exactly the bound is sent as it is
	} {
		t.Run(fmt.Sprintf("%dx%d", c.w, c.h), func(t *testing.T) {
			n := testNodeWith(t, "")
			f := detect.Frame{W: c.w, H: c.h, Y: make([]byte, c.w*c.h)}
			stub := &faceStub{body: `{"faces":[]}`}
			n.detector = stub.remote(t)
			got, ok := n.neuralFaces(f, detect.Box{X2: c.w, Y2: c.h}, 0)
			if !ok || len(got) != 0 {
				t.Fatalf("faces = %+v, ok = %v", got, ok)
			}
			_, sizes, bodies := stub.sent()
			if sizes[0] != [2]int{c.sw, c.sh} {
				t.Fatalf("sent size = %v, want %dx%d", sizes[0], c.sw, c.sh)
			}
			if len(bodies[0]) != c.sw*c.sh*3 {
				t.Fatalf("sent %d bytes, want %d", len(bodies[0]), c.sw*c.sh*3)
			}
		})
	}
}

// Weak faces and faces smaller than the minimum are dropped; the size is the
// longer side of the box in the picture's pixels.
func TestNeuralFacesFiltersSmallAndWeak(t *testing.T) {
	n := testNodeWith(t, "")
	f := detect.Frame{W: 200, H: 200, Y: make([]byte, 200*200)}
	stub := &faceStub{body: facesJSON(
		[3]any{0.59, [4]float64{0, 0, 0.9, 0.9}, neuralEmbedding(1)},     // too weak
		[3]any{0.60, [4]float64{0, 0, 0.195, 0.195}, neuralEmbedding(2)}, // 39 px, too small
		[3]any{0.60, [4]float64{0, 0, 0.2, 0.2}, neuralEmbedding(3)},     // 40 px, at the minimum
		[3]any{0.90, [4]float64{0, 0, 0.05, 0.5}, neuralEmbedding(4)},    // narrow but 100 px tall
	)}
	n.detector = stub.remote(t)

	got, ok := n.neuralFaces(f, detect.Box{X2: 200, Y2: 200}, 40)
	if !ok || len(got) != 2 {
		t.Fatalf("faces = %+v, ok = %v", got, ok)
	}
	if got[0].Embedding[0] != 3 || got[1].Embedding[0] != 4 {
		t.Fatalf("kept %v and %v", got[0].Embedding[0], got[1].Embedding[0])
	}
}

// Without a detector or with an empty box there is nothing to ask.
func TestNeuralFacesNoDetectorOrBox(t *testing.T) {
	n := testNodeWith(t, "")
	f := detect.Frame{W: 10, H: 10, Y: make([]byte, 100)}
	if _, ok := n.neuralFaces(f, detect.Box{X2: 10, Y2: 10}, 0); ok {
		t.Fatal("neural faces without a detector")
	}
	stub := &faceStub{body: `{"faces":[]}`}
	n.detector = stub.remote(t)
	if _, ok := n.neuralFaces(f, detect.Box{X1: 5, Y1: 5, X2: 5, Y2: 8}, 0); ok {
		t.Fatal("neural faces of an empty box")
	}
	if calls, _, _ := stub.sent(); calls != 0 {
		t.Fatalf("an empty box was sent: %d calls", calls)
	}
}

// An event uses the face models when they answer, the cascade only when they
// are missing, and nothing when they are there but busy.
func TestFacesOfNeuralFaces(t *testing.T) {
	gray, w, h := sampleFrame(t)
	at := time.Now().Truncate(time.Second)
	job := func(n *Node, eventID string) faceJob {
		return faceJob{camera: "yard", eventID: eventID, at: at, frame: gray, w: w, h: h}
	}

	// The models answer: their embedding is what the event's face is made of,
	// so a later face with the same embedding matches it.
	n := testNodeWith(t, "")
	e := startTestEvent(n, "yard", "e-neural", at)
	emb := neuralEmbedding(7)
	stub := &faceStub{body: facesJSON([3]any{0.9, [4]float64{0.1, 0.1, 0.5, 0.5}, emb})}
	n.detector = stub.remote(t)
	n.facesOf(job(n, e.ID))
	got, _ := n.Events().Get(e.ID)
	if len(got.Faces) != 1 {
		t.Fatalf("faces on the event = %+v", got.Faces)
	}
	m := n.FaceLibrary().Recognize("door", "e-later", at.Add(time.Second), []faces.FaceInput{{Embedding: emb}}, 0.99)
	if len(m) != 1 || m[0].PersonID != got.Faces[0].PersonID {
		t.Fatalf("the event's face was not the model's embedding: %+v, match %+v", got.Faces, m)
	}

	// The models are missing (400 or 404): the cascade finds the face.
	for _, status := range []int{http.StatusBadRequest, http.StatusNotFound} {
		n := testNodeWith(t, "")
		e := startTestEvent(n, "yard", "e-cascade", at)
		stub := &faceStub{status: status, body: "no face model"}
		n.detector = stub.remote(t)
		n.facesOf(job(n, e.ID))
		got, _ := n.Events().Get(e.ID)
		if len(got.Faces) != 1 {
			t.Fatalf("%d: no cascade fallback: %+v", status, got.Faces)
		}
		if calls, _, _ := stub.sent(); calls != 1 {
			t.Fatalf("%d: detector calls = %d", status, calls)
		}
	}

	// The models are there but busy: no face is added the other way, as the
	// two kinds of embedding cannot be compared.
	for _, status := range []int{http.StatusInternalServerError, http.StatusServiceUnavailable} {
		n := testNodeWith(t, "")
		e := startTestEvent(n, "yard", "e-busy", at)
		stub := &faceStub{status: status, body: "busy"}
		n.detector = stub.remote(t)
		n.facesOf(job(n, e.ID))
		got, _ := n.Events().Get(e.ID)
		if len(got.Faces) != 0 {
			t.Fatalf("%d: the cascade ran while the models were busy: %+v", status, got.Faces)
		}
		if calls, _, _ := stub.sent(); calls != 1 {
			t.Fatalf("%d: detector calls = %d", status, calls)
		}
	}
}

// Enrolling a picture uses the models: the largest picture is scaled to 1280
// for them, the best scored face is taken and its box is mapped back for the
// thumbnail.
func TestEnrollPictureNeural(t *testing.T) {
	n := testNodeWith(t, "")
	img := testPicture(1600, 800)
	gray, w, h := faces.GrayOf(img)
	best := neuralEmbedding(9)
	stub := &faceStub{body: facesJSON(
		[3]any{0.7, [4]float64{0, 0, 0.2, 0.2}, neuralEmbedding(2)},
		[3]any{0.9, [4]float64{0.25, 0.25, 0.75, 0.75}, best},
	)}
	n.detector = stub.remote(t)

	got, ok := n.EnrollPicture(img)
	if !ok {
		t.Fatal("no face enrolled")
	}
	if !reflect.DeepEqual(got.Embedding, faces.Descriptor(best)) {
		t.Fatalf("embedding = %v, want the best scored face", got.Embedding[:2])
	}
	_, sizes, bodies := stub.sent()
	if sizes[0] != [2]int{1280, 640} || len(bodies[0]) != 1280*640*3 {
		t.Fatalf("sent %v of %d bytes", sizes[0], len(bodies[0]))
	}
	// 0.25..0.75 of the 1280x640 sent picture is 400,200..1200,600 in the
	// 1600x800 one.
	want := faces.Box{X1: 400, Y1: 200, X2: 1200, Y2: 600}
	if wantThumb := faces.ThumbnailGray(gray, w, h, want, faces.ThumbnailSize); !bytes.Equal(got.Thumbnail, wantThumb) {
		t.Fatalf("thumbnail is not of the mapped box %+v", want)
	}
}

// Without the face models (or without a detector at all) enrolling falls
// back to the built-in cascade.
func TestEnrollPictureCascadeFallback(t *testing.T) {
	raw, err := os.ReadFile("../faces/testdata/sample.jpg")
	if err != nil {
		t.Fatal(err)
	}
	img, err := faces.DecodeImage(raw)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name  string
		stub  *faceStub
		useIt bool
	}{
		{"no detector", nil, false},
		{"no face model", &faceStub{status: http.StatusNotFound, body: "nope"}, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			n := testNodeWith(t, "")
			if c.useIt {
				n.detector = c.stub.remote(t)
			}
			got, ok := n.EnrollPicture(img)
			if !ok {
				t.Fatal("the cascade found no face")
			}
			if len(got.Embedding) != 3*faces.EmbedSize*faces.EmbedSize || len(got.Thumbnail) == 0 {
				t.Fatalf("built-in embedding = %d values, thumbnail %d bytes", len(got.Embedding), len(got.Thumbnail))
			}
		})
	}
}

// When the models answer, a weak face, no face or an error never falls back
// to the cascade, even on a picture the cascade would find a face in.
func TestEnrollPictureDoesNotFallBackWhenModelsAnswer(t *testing.T) {
	raw, err := os.ReadFile("../faces/testdata/sample.jpg")
	if err != nil {
		t.Fatal(err)
	}
	img, err := faces.DecodeImage(raw)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name   string
		status int
		body   string
	}{
		{"weak face", 0, facesJSON([3]any{0.5, [4]float64{0.1, 0.1, 0.5, 0.5}, neuralEmbedding(1)})},
		{"no face", 0, `{"faces":[]}`},
		{"busy", http.StatusInternalServerError, "busy"},
	} {
		t.Run(c.name, func(t *testing.T) {
			n := testNodeWith(t, "")
			n.detector = (&faceStub{status: c.status, body: c.body}).remote(t)
			if got, ok := n.EnrollPicture(img); ok {
				t.Fatalf("fell back to the cascade: %+v", got)
			}
		})
	}
}
