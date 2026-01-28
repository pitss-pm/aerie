// Package detect turns pictures into objects with the detection
// pipeline. A model is pluggable: the same code decodes the output of a YOLO
// network, and motion boxes can stand in for a model when none is set up.
package detect

import (
	"context"
	"image"
	"math"
)

// Box is an area of a picture, in pixels.
type Box struct{ X1, Y1, X2, Y2 int }

// Empty reports whether the box covers nothing.
func (b Box) Empty() bool { return b.X2 <= b.X1 || b.Y2 <= b.Y1 }

// Area is the number of pixels covered.
func (b Box) Area() int { return max(b.X2-b.X1, 0) * max(b.Y2-b.Y1, 0) }

// IoU is the share of the two boxes that overlaps.
func (b Box) IoU(o Box) float64 {
	i := Box{max(b.X1, o.X1), max(b.Y1, o.Y1), min(b.X2, o.X2), min(b.Y2, o.Y2)}
	inter := i.Area()
	union := b.Area() + o.Area() - inter
	if union <= 0 {
		return 0
	}
	return float64(inter) / float64(union)
}

// Detection is one object found: what it is thought to be, how sure, and where.
type Detection struct {
	Label string
	Score float64
	Box   Box
}

// Frame is one picture: the three planes of an I420 frame, or only Y for a
// gray one. The planes are W wide (U and V W/2), with rows packed.
type Frame struct {
	W, H int
	Y    []byte
	U, V []byte
}

// RGB returns the picture as packed red, green, blue bytes.
func (f Frame) RGB() []byte {
	out := make([]byte, f.W*f.H*3)
	full := len(f.U) > 0 && len(f.V) > 0
	for y := range f.H {
		for x := range f.W {
			i := y*f.W + x
			l := float64(f.Y[i])
			u, v := 128.0, 128.0
			if full {
				j := (y/2)*(f.W/2) + x/2
				u, v = float64(f.U[j]), float64(f.V[j])
			}
			c := l - 16
			u -= 128
			v -= 128
			if c < 0 {
				c = 0
			}
			o := i * 3
			out[o] = clamp8(1.164*c + 1.793*v)
			out[o+1] = clamp8(1.164*c - 0.213*u - 0.533*v)
			out[o+2] = clamp8(1.164*c + 2.112*u)
		}
	}
	return out
}

func clamp8(v float64) byte { return byte(math.Max(0, math.Min(255, math.Round(v)))) }

// Tensor is a model's input or output: numbers in row-major order.
type Tensor struct {
	Shape []int
	Data  []float32
}

// Model is one object detection network. Implementations take a picture as
// NCHW floats and give their raw output tensors.
type Model interface {
	Name() string
	// Input is the width and height of the picture the model takes.
	Input() (w, h int)
	Run(ctx context.Context, input []float32) ([]Tensor, error)
}

// MotionModel turns motion boxes into detections. It is the detector when no
// object model is set up: Aerie still tracks what moves and keeps events of it.
type MotionModel struct {
	W, H int
	// Boxes is what motion found in the picture being analysed.
	Boxes []Box
	// Threshold is the least share of the picture a box must cover.
	Threshold float64
}

func (m *MotionModel) Name() string { return "motion" }

func (m *MotionModel) Input() (int, int) { return m.W, m.H }

// Run ignores the picture: the boxes were set by the motion detector that
// looked at it. It returns each box as a detection with the label "motion".
func (m *MotionModel) Run(ctx context.Context, _ []float32) ([]Tensor, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	out := make([]float32, 0, len(m.Boxes)*5)
	for _, b := range m.Boxes {
		area := float64(b.Area()) / math.Max(float64(m.W*m.H), 1)
		if b.Empty() || area < m.Threshold {
			continue
		}
		out = append(out, float32(b.X1), float32(b.Y1), float32(b.X2), float32(b.Y2), float32(area))
	}
	return []Tensor{{Shape: []int{len(out) / 5, 5}, Data: out}}, nil
}

var _ Model = (*MotionModel)(nil)

// Rect is the box as an image rectangle, for cropping.
func (b Box) Rect() image.Rectangle { return image.Rect(b.X1, b.Y1, b.X2, b.Y2) }

// Clamp keeps the box inside a picture of w by h.
func (b Box) Clamp(w, h int) Box {
	return Box{max(0, min(b.X1, w-1)), max(0, min(b.Y1, h-1)), max(0, min(b.X2, w)), max(0, min(b.Y2, h))}
}
