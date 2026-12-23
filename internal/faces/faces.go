// Package faces finds faces in pictures, turns each face into a compact
// embedding and keeps them in a library of known people and unknown
// clusters. Everything is pure Go: the detector is the pigo cascade and the
// embedding is a normalised grayscale patch with its gradients.
package faces

import (
	"bytes"
	_ "embed"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"math"
	"sort"
	"sync"

	"github.com/esimov/pigo/core"
)

const (
	// DefaultMinSize is the smallest face looked for, in pixels, when no
	// face size setting is configured.
	DefaultMinSize = 24
	// DefaultMinScore is the smallest pigo cascade score kept. Weak
	// detections on texture, tile and edge patterns are false positives.
	DefaultMinScore = 20.0
	// EmbedSize is the side of the normalised patch a face embedding starts
	// from: EmbedSize x EmbedSize grayscale samples.
	EmbedSize = 24
	// ThumbnailSize is the side of the JPEG crop kept for a face.
	ThumbnailSize = 96
)

//go:embed cascade/facefinder
var cascadeBytes []byte

var (
	cascadeOnce sync.Once
	cascade     *pigo.Pigo
	cascadeErr  error
)

// loadCascade unpacks the embedded facefinder cascade once.
func loadCascade() (*pigo.Pigo, error) {
	cascadeOnce.Do(func() {
		cascade, cascadeErr = pigo.NewPigo().Unpack(cascadeBytes)
	})
	return cascade, cascadeErr
}

// Box is an axis-aligned face box in frame pixels.
type Box struct {
	X1, Y1, X2, Y2 int
}

func (b Box) empty() bool { return b.X2 <= b.X1 || b.Y2 <= b.Y1 }

func (b Box) side() int { return max(b.X2-b.X1, b.Y2-b.Y1) }

func (b Box) clamp(w, h int) Box {
	b.X1, b.Y1 = max(b.X1, 0), max(b.Y1, 0)
	b.X2, b.Y2 = min(b.X2, w), min(b.Y2, h)
	return b
}

// squared returns the largest square centred on b, so embedding and
// thumbnail crops do not depend on a rectangular detection.
func (b Box) squared() Box {
	cx, cy := (b.X1+b.X2)/2, (b.Y1+b.Y2)/2
	s := b.side()
	x0, y0 := cx-s/2, cy-s/2
	return Box{X1: x0, Y1: y0, X2: x0 + s, Y2: y0 + s}
}

// Detection is one face found in a picture and the cascade score that found
// it. Higher scores are stronger detections.
type Detection struct {
	Box   Box
	Score float64
}

// Descriptor is a face embedding. Two faces are compared with Similarity;
// the same face under different lighting or small shifts keeps a high score.
type Descriptor []float32

// DetectGray finds faces in a w*h grayscale frame (the first w*h bytes of
// gray, as the motion pipeline carries it). minSize is the smallest face side
// in pixels; 0 uses DefaultMinSize. Detections weaker than DefaultMinScore
// are dropped. Results are sorted by score, strongest first, and deterministic
// for the same picture.
func DetectGray(gray []byte, w, h, minSize int) []Detection {
	if w <= 0 || h <= 0 || len(gray) < w*h {
		return nil
	}
	if minSize <= 0 {
		minSize = DefaultMinSize
	}
	if minSize > w || minSize > h {
		return nil
	}
	c, err := loadCascade()
	if err != nil {
		return nil
	}
	cp := pigo.CascadeParams{
		MinSize:     minSize,
		MaxSize:     max(w, h),
		ShiftFactor: 0.1,
		ScaleFactor: 1.1,
		ImageParams: pigo.ImageParams{Pixels: gray[:w*h], Rows: h, Cols: w, Dim: w},
	}
	raw := c.RunCascade(cp, 0.0)
	if len(raw) == 0 {
		return nil
	}
	clustered := c.ClusterDetections(raw, 0.2)
	out := make([]Detection, 0, len(clustered))
	for _, d := range clustered {
		if d.Scale <= 0 || float64(d.Q) < DefaultMinScore {
			continue
		}
		half := d.Scale / 2
		box := Box{X1: d.Col - half, Y1: d.Row - half, X2: d.Col - half + d.Scale, Y2: d.Row - half + d.Scale}.clamp(w, h)
		if box.empty() {
			continue
		}
		out = append(out, Detection{Box: box, Score: float64(d.Q)})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Score != out[j].Score {
			return out[i].Score > out[j].Score
		}
		if out[i].Box.X1 != out[j].Box.X1 {
			return out[i].Box.X1 < out[j].Box.X1
		}
		if out[i].Box.Y1 != out[j].Box.Y1 {
			return out[i].Box.Y1 < out[j].Box.Y1
		}
		return out[i].Box.X2 < out[j].Box.X2
	})
	return out
}

// DecodeImage decodes a JPEG or PNG picture.
func DecodeImage(data []byte) (image.Image, error) {
	img, _, err := image.Decode(bytes.NewReader(data))
	return img, err
}

// GrayOf converts any picture to a w*h luma plane and its dimensions.
func GrayOf(img image.Image) ([]byte, int, int) {
	if img == nil {
		return nil, 0, 0
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return nil, 0, 0
	}
	gray := make([]byte, w*h)
	switch m := img.(type) {
	case *image.Gray:
		for y := 0; y < h; y++ {
			off := m.PixOffset(b.Min.X, b.Min.Y+y)
			copy(gray[y*w:(y+1)*w], m.Pix[off:off+w])
		}
	case *image.YCbCr:
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				gray[y*w+x] = m.Y[m.YOffset(b.Min.X+x, b.Min.Y+y)]
			}
		}
	default:
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				c := color.GrayModel.Convert(img.At(b.Min.X+x, b.Min.Y+y)).(color.Gray)
				gray[y*w+x] = c.Y
			}
		}
	}
	return gray, w, h
}

// areaMean returns the mean brightness of the continuous source rectangle
// [x0,x1) x [y0,y1), weighting pixels by how much of each they cover. A
// rectangle that lies outside the frame clamps to the nearest edge pixel.
func areaMean(gray []byte, w, h int, x0, y0, x1, y1 float64) float64 {
	nearest := func() float64 {
		px := min(max(int(math.Floor((x0+x1)/2)), 0), w-1)
		py := min(max(int(math.Floor((y0+y1)/2)), 0), h-1)
		return float64(gray[py*w+px])
	}
	cx0, cx1 := max(0.0, x0), min(float64(w), x1)
	cy0, cy1 := max(0.0, y0), min(float64(h), y1)
	if cx1 <= cx0 || cy1 <= cy0 {
		return nearest()
	}
	px0, px1 := max(int(math.Floor(cx0)), 0), min(int(math.Ceil(cx1)), w)
	py0, py1 := max(int(math.Floor(cy0)), 0), min(int(math.Ceil(cy1)), h)
	var sum, weight float64
	for py := py0; py < py1; py++ {
		oy := math.Min(cy1, float64(py+1)) - math.Max(cy0, float64(py))
		if oy <= 0 {
			continue
		}
		row := gray[py*w : py*w+w]
		for px := px0; px < px1; px++ {
			ox := math.Min(cx1, float64(px+1)) - math.Max(cx0, float64(px))
			if ox <= 0 {
				continue
			}
			sum += float64(row[px]) * ox * oy
			weight += ox * oy
		}
	}
	if weight == 0 {
		return nearest()
	}
	return sum / weight
}

// sampleSquare resizes the square (x0,y0) with the given side to n x n values
// by area averaging, which handles both shrinking and enlarging without
// aliasing.
func sampleSquare(gray []byte, w, h int, x0, y0, side float64, n int) []float32 {
	out := make([]float32, n*n)
	if side <= 0 || w <= 0 || h <= 0 || len(gray) < w*h {
		return out
	}
	step := side / float64(n)
	for j := 0; j < n; j++ {
		sy0 := y0 + float64(j)*step
		for i := 0; i < n; i++ {
			sx0 := x0 + float64(i)*step
			out[j*n+i] = float32(areaMean(gray, w, h, sx0, sy0, sx0+step, sy0+step))
		}
	}
	return out
}

// normalizePatch turns a patch into zero mean, unit variance values, so
// brightness and contrast changes do not move the embedding. A flat patch
// (no detail at all) becomes all zeros.
func normalizePatch(patch []float32) {
	if len(patch) == 0 {
		return
	}
	var sum float64
	for _, v := range patch {
		sum += float64(v)
	}
	mean := sum / float64(len(patch))
	var sq float64
	for _, v := range patch {
		d := float64(v) - mean
		sq += d * d
	}
	std := math.Sqrt(sq / float64(len(patch)))
	if std < 1e-3 {
		for i := range patch {
			patch[i] = 0
		}
		return
	}
	for i, v := range patch {
		patch[i] = float32((float64(v) - mean) / std)
	}
}

// EmbedGray computes a face embedding from a square crop around b: the
// contrast-normalised 24x24 patch followed by its horizontal and vertical
// gradients. It returns nil when the frame or box is empty.
func EmbedGray(gray []byte, w, h int, b Box) Descriptor {
	if w <= 0 || h <= 0 || len(gray) < w*h {
		return nil
	}
	sq := b.squared()
	if sq.empty() {
		return nil
	}
	side := float64(sq.side())
	patch := sampleSquare(gray, w, h, float64(sq.X1), float64(sq.Y1), side, EmbedSize)
	normalizePatch(patch)
	const n = EmbedSize
	desc := make(Descriptor, 3*n*n)
	copy(desc[:n*n], patch)
	for y := 0; y < n; y++ {
		for x := 0; x < n; x++ {
			xl, xr := max(x-1, 0), min(x+1, n-1)
			yl, yr := max(y-1, 0), min(y+1, n-1)
			gx := (patch[y*n+xr] - patch[y*n+xl]) * 0.5
			gy := (patch[yr*n+x] - patch[yl*n+x]) * 0.5
			desc[n*n+y*n+x] = gx
			desc[2*n*n+y*n+x] = gy
		}
	}
	var norm float64
	for _, v := range desc {
		norm += float64(v) * float64(v)
	}
	if norm == 0 {
		return nil
	}
	inv := float32(1 / math.Sqrt(norm))
	for i := range desc {
		desc[i] *= inv
	}
	return desc
}

// Similarity is the cosine similarity of two embeddings: 1 for identical
// directions, 0 for unrelated ones. Empty or differently sized embeddings
// have similarity 0. The cosine of a face model's embeddings is put on the
// scale of the built-in ones, so one set of thresholds serves both.
func Similarity(a, b Descriptor) float64 {
	if len(a) == 0 || len(a) != len(b) {
		return 0
	}
	var dot, na, nb float64
	for i := range a {
		x, y := float64(a[i]), float64(b[i])
		dot += x * y
		na += x * x
		nb += y * y
	}
	if na == 0 || nb == 0 {
		return 0
	}
	s := dot / math.Sqrt(na*nb)
	if s > 1 {
		s = 1
	} else if s < -1 {
		s = -1
	}
	if len(a) == modelSize {
		return calibrate(s)
	}
	return s
}

const (
	// modelSize is the length of a face model's embedding (see
	// detect.FaceEmbedSize); the built-in ones are longer.
	modelSize = 256
	// modelSame is the cosine at which the model's embeddings are taken for one
	// person. On test video pairs of one person scored 0.47 and up and pairs
	// of different people under 0.3.
	modelSame = 0.40
)

// calibrate maps a model's cosine so that modelSame reads as
// DefaultPeopleMinSimilarity, keeping 0 and 1 where they are.
func calibrate(c float64) float64 {
	switch {
	case c <= 0:
		return c
	case c <= modelSame:
		return c * DefaultPeopleMinSimilarity / modelSame
	}
	return DefaultPeopleMinSimilarity + (c-modelSame)*(1-DefaultPeopleMinSimilarity)/(1-modelSame)
}

// ThumbnailGray cuts a square crop around b from a grayscale frame, resizes
// it to size x size and returns it as a JPEG. size 0 uses ThumbnailSize.
func ThumbnailGray(gray []byte, w, h int, b Box, size int) []byte {
	if size <= 0 {
		size = ThumbnailSize
	}
	if w <= 0 || h <= 0 || len(gray) < w*h {
		return nil
	}
	sq := b.squared()
	if sq.empty() {
		return nil
	}
	// A little margin around the face box makes a friendlier crop and leaves
	// room for hair and chin.
	const grow = 1.2
	side := float64(sq.side()) * grow
	cx := float64(sq.X1+sq.X2) / 2
	cy := float64(sq.Y1+sq.Y2) / 2
	vals := sampleSquare(gray, w, h, cx-side/2, cy-side/2, side, size)
	img := image.NewGray(image.Rect(0, 0, size, size))
	for i, v := range vals {
		img.Pix[i] = uint8(min(max(v, 0), 255) + 0.5)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}); err != nil {
		return nil
	}
	return buf.Bytes()
}
