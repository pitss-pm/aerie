package faces

import (
	"math"
	"testing"
)

// modelPair returns two 256 value descriptors whose cosine is cos.
func modelPair(cos float64) (Descriptor, Descriptor) {
	a := make(Descriptor, modelSize)
	a[0] = 1
	b := make(Descriptor, modelSize)
	b[0] = float32(cos)
	b[1] = float32(math.Sqrt(1 - cos*cos))
	return a, b
}

// A face model's cosine is put on the built-in scale: 0.40 reads as 0.70,
// 1 stays 1, 0 stays 0 and a negative cosine is unchanged.
func TestSimilarityCalibratesModelEmbeddings(t *testing.T) {
	for _, c := range []struct{ cos, want float64 }{
		{0.40, DefaultPeopleMinSimilarity},
		{0.20, 0.35},
		{0.70, 0.85},
		{0.00, 0.00},
		{1.00, 1.00},
		{-0.50, -0.50},
	} {
		a, b := modelPair(c.cos)
		if got := Similarity(a, b); math.Abs(got-c.want) > 1e-6 {
			t.Errorf("similarity of cosine %.2f = %.6f, want %.2f", c.cos, got, c.want)
		}
		if got := Similarity(b, a); math.Abs(got-c.want) > 1e-6 {
			t.Errorf("reversed similarity of cosine %.2f = %.6f, want %.2f", c.cos, got, c.want)
		}
	}

	// A zero fingerprint has no direction, calibrated or not.
	if got := Similarity(make(Descriptor, modelSize), make(Descriptor, modelSize)); got != 0 {
		t.Errorf("zero descriptors = %v", got)
	}
}

// The calibration never goes down as the cosine grows, and it is continuous
// at the point where the two straight pieces meet.
func TestCalibrateMonotonic(t *testing.T) {
	prev := math.Inf(-1)
	for c := -1.0; c <= 1.0001; c += 0.005 {
		got := calibrate(c)
		if got < prev-1e-12 {
			t.Fatalf("calibrate(%v) = %v, below %v", c, got, prev)
		}
		prev = got
	}
	if calibrate(0) != 0 || calibrate(1) != 1 {
		t.Fatalf("ends: %v %v", calibrate(0), calibrate(1))
	}
	if math.Abs(calibrate(modelSame)-DefaultPeopleMinSimilarity) > 1e-12 {
		t.Fatalf("calibrate(%v) = %v, want %v", modelSame, calibrate(modelSame), DefaultPeopleMinSimilarity)
	}
	const eps = 1e-9
	if math.Abs(calibrate(modelSame+eps)-calibrate(modelSame-eps)) > 1e-6 {
		t.Fatalf("calibration jumps at %v: %v vs %v", modelSame, calibrate(modelSame-eps), calibrate(modelSame+eps))
	}
}

// The built-in descriptors are compared as before: only a 256 value
// embedding is calibrated.
func TestSimilarityLeavesBuiltInDescriptors(t *testing.T) {
	a := make(Descriptor, 3*EmbedSize*EmbedSize)
	a[0] = 1
	b := make(Descriptor, len(a))
	b[0], b[1] = 0.8, 0.6 // cosine 0.8
	if got := Similarity(a, b); math.Abs(got-0.8) > 1e-6 {
		t.Fatalf("built-in similarity = %v, want the raw 0.8", got)
	}
	// The test can tell the two scales apart: 0.8 calibrates to 0.9.
	if math.Abs(calibrate(0.8)-0.8) < 1e-6 {
		t.Fatalf("calibrate(0.8) = %v, the same as the raw cosine", calibrate(0.8))
	}
}
