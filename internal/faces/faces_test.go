package faces

import (
	"bytes"
	"image"
	"image/jpeg"
	"math"
	"math/rand"
	"os"
	"testing"
)

// loadSample reads the bundled sample portrait as a grayscale luma plane.
func loadSample(t *testing.T) ([]byte, int, int) {
	t.Helper()
	b, err := os.ReadFile("testdata/sample.jpg")
	if err != nil {
		t.Fatal(err)
	}
	img, err := DecodeImage(b)
	if err != nil {
		t.Fatal(err)
	}
	gray, w, h := GrayOf(img)
	if len(gray) != w*h || w == 0 || h == 0 {
		t.Fatalf("bad gray plane: %dx%d len %d", w, h, len(gray))
	}
	return gray, w, h
}

func sampleFace(t *testing.T) ([]byte, int, int, Box) {
	t.Helper()
	gray, w, h := loadSample(t)
	dets := DetectGray(gray, w, h, 0)
	if len(dets) == 0 {
		t.Fatal("no face found in the sample image")
	}
	return gray, w, h, dets[0].Box
}

func TestDetectSample(t *testing.T) {
	gray, w, h, box := sampleFace(t)
	if got := DetectGray(gray, w, h, 0); len(got) == 0 || got[0].Score < DefaultMinScore {
		t.Fatalf("sample face score below threshold: %+v", got)
	}
	if box.X1 < 0 || box.Y1 < 0 || box.X2 > w || box.Y2 > h || box.empty() {
		t.Fatalf("box outside picture: %+v in %dx%d", box, w, h)
	}
	if box.side() < 100 {
		t.Fatalf("face box too small for a 320x400 portrait: %+v", box)
	}
	// Same picture gives the same detections in the same order.
	again := DetectGray(gray, w, h, 0)
	if len(again) == 0 || again[0].Box != box {
		t.Fatalf("detection not deterministic: %+v vs %+v", again, box)
	}
	// A minimum size above the shorter side finds nothing, the default and
	// an explicit default agree, and invalid frames are rejected quietly.
	if got := DetectGray(gray, w, h, w+1); len(got) != 0 {
		t.Fatalf("oversized minimum found %+v", got)
	}
	if got := DetectGray(gray, w, h, DefaultMinSize); len(got) == 0 || got[0].Box != box {
		t.Fatalf("explicit default min size differs: %+v", got)
	}
	if got := DetectGray(nil, w, h, 0); len(got) != 0 {
		t.Fatalf("nil frame found %+v", got)
	}
	if got := DetectGray(gray, 0, h, 0); len(got) != 0 {
		t.Fatalf("zero width found %+v", got)
	}
}

// A textured pattern that the cascade accepts with a low score must not be
// returned as a face; otherwise floor tiles and wall edges fill the library.
func TestDetectDropsLowScorePattern(t *testing.T) {
	const w, h = 640, 360
	gray := make([]byte, w*h)
	seed := int64(58) * 2654435761
	for y := range h {
		for x := range w {
			s := &seed
			*s = *s*6364136223846793005 + 1442695040888963407
			if (*s>>60)%5 == 0 {
				gray[y*w+x] = byte(40 + ((*s >> 48) % 176))
			} else {
				gray[y*w+x] = byte(80 + ((x*58 + y) % 60))
			}
		}
	}
	if dets := DetectGray(gray, w, h, 24); len(dets) != 0 {
		t.Fatalf("low score false positives kept: %+v", dets)
	}
}

// resizeNearest scales a gray frame, as a cheap camera/picture variation.
func resizeNearest(gray []byte, w, h int, sx, sy float64) ([]byte, int, int) {
	nw, nh := int(float64(w)*sx), int(float64(h)*sy)
	out := make([]byte, nw*nh)
	for y := 0; y < nh; y++ {
		for x := 0; x < nw; x++ {
			px := min(int(float64(x)/sx), w-1)
			py := min(int(float64(y)/sy), h-1)
			out[y*nw+x] = gray[py*w+px]
		}
	}
	return out, nw, nh
}

// The same face under brightness, contrast, JPEG, small shifts and scaling
// variations stays well above the default matching threshold; noise, an
// unrelated crop and an inverted picture do not.
func TestEmbedMatchesSameFaceVariations(t *testing.T) {
	gray, w, h, box := sampleFace(t)
	base := EmbedGray(gray, w, h, box)
	if len(base) != 3*EmbedSize*EmbedSize {
		t.Fatalf("embedding has %d values, want %d", len(base), 3*EmbedSize*EmbedSize)
	}

	bright := make([]byte, w*h)
	contrast := make([]byte, w*h)
	inverted := make([]byte, w*h)
	for i, v := range gray {
		bright[i] = uint8(min(int(v)+40, 255))
		contrast[i] = uint8(min(int(float64(v)*1.3), 255))
		inverted[i] = 255 - v
	}
	im := image.NewGray(image.Rect(0, 0, w, h))
	copy(im.Pix, gray)
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, im, &jpeg.Options{Quality: 40}); err != nil {
		t.Fatal(err)
	}
	re, err := DecodeImage(jpg.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	regray, rw, rh := GrayOf(re)

	shifted := make([]byte, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			shifted[y*w+x] = gray[max(y-3, 0)*w+max(x-3, 0)]
		}
	}
	small, nw, nh := resizeNearest(gray, w, h, 0.75, 0.75)
	smallDets := DetectGray(small, nw, nh, 0)
	if len(smallDets) == 0 {
		t.Fatal("no face found after scaling")
	}

	for name, tc := range map[string]struct {
		gray   []byte
		w, h   int
		box    Box
		expect float64
	}{
		"brightness": {bright, w, h, box, 0.90},
		"contrast":   {contrast, w, h, box, 0.90},
		"jpeg":       {regray, rw, rh, box, 0.90},
		"shift":      {shifted, w, h, box, 0.85},
		"scale":      {small, nw, nh, smallDets[0].Box, 0.85},
	} {
		got := Similarity(base, EmbedGray(tc.gray, tc.w, tc.h, tc.box))
		if got < tc.expect || got < 0.70 {
			t.Errorf("%s similarity %.3f, want at least %.2f (and 0.70)", name, got, tc.expect)
		}
	}

	// Self-similarity is 1.
	if s := Similarity(base, base); math.Abs(s-1) > 1e-6 {
		t.Errorf("self similarity %.6f", s)
	}

	// A seeded noise picture and a non-face crop are unrelated.
	rnd := rand.New(rand.NewSource(1))
	noise := make([]byte, w*h)
	for i := range noise {
		noise[i] = uint8(rnd.Intn(256))
	}
	if s := Similarity(base, EmbedGray(noise, w, h, box)); s >= 0.3 {
		t.Errorf("noise similarity %.3f is too high", s)
	}
	bg := box.squared()
	bg = Box{X1: 0, Y1: 0, X2: bg.side(), Y2: bg.side()}
	if s := Similarity(base, EmbedGray(gray, w, h, bg)); s >= 0.5 {
		t.Errorf("background crop similarity %.3f is too high", s)
	}
	if s := Similarity(base, EmbedGray(inverted, w, h, box)); s >= 0 {
		t.Errorf("inverted picture similarity %.3f should be negative", s)
	}

	// Flat pictures have no features and no embedding.
	flat := make([]byte, w*h)
	for i := range flat {
		flat[i] = 128
	}
	if EmbedGray(flat, w, h, box) != nil {
		t.Error("flat picture produced an embedding")
	}
	if EmbedGray(gray, w, h, Box{}) != nil {
		t.Error("empty box produced an embedding")
	}
	if Similarity(nil, base) != 0 || Similarity(base, Descriptor{1, 0}) != 0 {
		t.Error("unrelated descriptor sizes should have zero similarity")
	}
	if Similarity(Descriptor{0, 0}, Descriptor{0, 0}) != 0 {
		t.Error("zero descriptors should have zero similarity")
	}

	// Synthetic descriptors: known cosine values.
	v := Descriptor{1, 0}
	w8 := Descriptor{0.8, 0.6}
	if s := Similarity(v, w8); math.Abs(s-0.8) > 1e-6 {
		t.Errorf("cosine %.6f, want 0.8", s)
	}
	if s := Similarity(Descriptor{1, 0, 0}, Descriptor{0, 1, 0}); s != 0 {
		t.Errorf("orthogonal vectors similarity %.3f", s)
	}
}

func TestThumbnailGray(t *testing.T) {
	gray, w, h, box := sampleFace(t)
	for _, size := range []int{0, 48} {
		thumb := ThumbnailGray(gray, w, h, box, size)
		if len(thumb) == 0 {
			t.Fatalf("size %d: no thumbnail", size)
		}
		img, err := jpeg.Decode(bytes.NewReader(thumb))
		if err != nil {
			t.Fatalf("size %d: thumbnail is not JPEG: %v", size, err)
		}
		want := size
		if want == 0 {
			want = ThumbnailSize
		}
		if b := img.Bounds(); b.Dx() != want || b.Dy() != want {
			t.Fatalf("size %d: thumbnail is %v", size, b)
		}
		if _, ok := img.(*image.Gray); !ok {
			t.Fatalf("size %d: thumbnail is %T, want grayscale", size, img)
		}
	}
	if ThumbnailGray(nil, w, h, box, 0) != nil || ThumbnailGray(gray, w, h, Box{}, 0) != nil {
		t.Fatal("empty frame or box should have no thumbnail")
	}
}

func TestGrayOfAndDecode(t *testing.T) {
	b, err := os.ReadFile("testdata/sample.jpg")
	if err != nil {
		t.Fatal(err)
	}
	img, err := DecodeImage(b)
	if err != nil {
		t.Fatal(err)
	}
	// Compare the generic path with the YCbCr fast path by converting.
	gray, w, h := GrayOf(img)
	rgba := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			rgba.Set(x, y, img.At(x, y))
		}
	}
	gray2, w2, h2 := GrayOf(rgba)
	if w2 != w || h2 != h || len(gray2) != len(gray) {
		t.Fatalf("dimension mismatch: %dx%d vs %dx%d", w2, h2, w, h)
	}
	for i := range gray {
		if d := int(gray[i]) - int(gray2[i]); d > 1 || d < -1 {
			t.Fatalf("pixel %d differs: %d vs %d", i, gray[i], gray2[i])
		}
	}
	if g, w, h := GrayOf(nil); g != nil || w != 0 || h != 0 {
		t.Fatal("nil image should convert to nothing")
	}
	if _, err := DecodeImage([]byte("not an image")); err == nil {
		t.Fatal("garbage decoded as an image")
	}
}
