package detect

import (
	"context"
	"errors"
	"math"
	"sort"
)

// Direct is a model that finds the boxes itself, like motion does, instead of
// returning a YOLO tensor to decode.
type Direct interface {
	Model
	Detect(w, h int) []Detection
}

// Detect implements Direct: each motion box is a detection.
func (m *MotionModel) Detect(w, h int) []Detection {
	var out []Detection
	for _, b := range m.Boxes {
		area := float64(b.Area()) / math.Max(float64(w*h), 1)
		if b.Empty() || area < m.Threshold {
			continue
		}
		out = append(out, Detection{Label: "motion", Score: area, Box: b.Clamp(w, h)})
	}
	return out
}

// Runner runs a model on a picture and turns its output into detections.
type Runner struct {
	Model     Model
	Labels    []string // class names, in the model's order
	Threshold float64  // least score to keep
	IoU       float64  // overlap above which the weaker of two boxes goes
	MinArea   int      // smallest box, in pixels of the picture
	Keep      map[string]bool
}

// ErrShape says a model's output is not a YOLO tensor.
var ErrShape = errors.New("detect: the model output is not a YOLO tensor")

// Detect finds the objects in one picture.
func (r *Runner) Detect(ctx context.Context, f Frame) ([]Detection, error) {
	if d, ok := r.Model.(Direct); ok {
		return r.filter(d.Detect(f.W, f.H)), nil
	}
	w, h := r.Model.Input()
	in, tf := preprocess(f, w, h)
	outs, err := r.Model.Run(ctx, in)
	if err != nil {
		return nil, err
	}
	var found []Detection
	for _, out := range outs {
		ds, err := DecodeYOLO(out, r.Labels)
		if err != nil {
			return nil, err
		}
		for _, d := range ds {
			d.Box = tf.back(d.Box).Clamp(f.W, f.H)
			found = append(found, d)
		}
	}
	return r.filter(NMS(found, r.IoU)), nil
}

func (r *Runner) filter(ds []Detection) []Detection {
	out := ds[:0]
	for _, d := range ds {
		if d.Score < r.Threshold || d.Box.Area() < max(r.MinArea, 1) {
			continue
		}
		if len(r.Keep) > 0 && !r.Keep[d.Label] {
			continue
		}
		out = append(out, d)
	}
	return out
}

// transform maps boxes in the model's letterboxed picture back to the camera's.
type transform struct {
	scale      float64
	padX, padY int
}

func (t transform) back(b Box) Box {
	at := func(v, pad int) int { return int(math.Round((float64(v) - float64(pad)) / t.scale)) }
	return Box{at(b.X1, t.padX), at(b.Y1, t.padY), at(b.X2, t.padX), at(b.Y2, t.padY)}
}

// preprocess letterboxes the picture into w by h and returns it as NCHW
// floats from 0 to 1.
func preprocess(f Frame, w, h int) ([]float32, transform) {
	scale := math.Min(float64(w)/float64(f.W), float64(h)/float64(f.H))
	if scale <= 0 {
		scale = 1
	}
	nw, nh := max(int(math.Round(float64(f.W)*scale)), 1), max(int(math.Round(float64(f.H)*scale)), 1)
	padX, padY := (w-nw)/2, (h-nh)/2
	rgb := f.RGB()
	out := make([]float32, 3*w*h)
	plane := w * h
	for y := range nh {
		sy := (float64(y)+0.5)/scale - 0.5
		for x := range nw {
			sx := (float64(x)+0.5)/scale - 0.5
			cr, cg, cb := bilinear(rgb, f.W, f.H, sx, sy)
			i := (padY+y)*w + padX + x
			out[i], out[plane+i], out[2*plane+i] = float32(cr/255), float32(cg/255), float32(cb/255)
		}
	}
	return out, transform{scale: scale, padX: padX, padY: padY}
}

// bilinear samples packed RGB at a point, holding the edges.
func bilinear(rgb []byte, w, h int, x, y float64) (r, g, b float64) {
	x, y = math.Max(0, math.Min(float64(w-1), x)), math.Max(0, math.Min(float64(h-1), y))
	x0, y0 := int(x), int(y)
	x1, y1 := min(x0+1, w-1), min(y0+1, h-1)
	fx, fy := x-float64(x0), y-float64(y0)
	at := func(x, y int) (float64, float64, float64) {
		i := (y*w + x) * 3
		return float64(rgb[i]), float64(rgb[i+1]), float64(rgb[i+2])
	}
	r00, g00, b00 := at(x0, y0)
	r10, g10, b10 := at(x1, y0)
	r01, g01, b01 := at(x0, y1)
	r11, g11, b11 := at(x1, y1)
	mix := func(a, b, c, d float64) float64 {
		top, bot := a+(b-a)*fx, c+(d-c)*fx
		return top + (bot-top)*fy
	}
	return mix(r00, r10, r01, r11), mix(g00, g10, g01, g11), mix(b00, b10, b01, b11)
}

// DecodeYOLO reads a YOLO output: [1, anchors, 4+classes] (v5 and v8) or
// [1, 4+classes, anchors] (v8 transposed), with an objectness column when the
// channel count is 5+classes (v5). Boxes are centre, size in the model's pixels.
func DecodeYOLO(t Tensor, labels []string) ([]Detection, error) {
	if len(t.Shape) != 3 || t.Shape[0] != 1 {
		return nil, ErrShape
	}
	a, b := t.Shape[1], t.Shape[2]
	chans, anchors := a, b
	at := func(i, j int) float32 { return t.Data[i*anchors+j] } // [C][A]
	if !plausible(a, len(labels)) && plausible(b, len(labels)) {
		chans, anchors = b, a
		at = func(i, j int) float32 { return t.Data[j*chans+i] } // [A][C]
	}
	if !plausible(chans, len(labels)) {
		return nil, ErrShape
	}
	hasObjectness := chans == 5+len(labels)
	if chans != 4+len(labels) && !hasObjectness {
		return nil, ErrShape
	}
	var out []Detection
	for j := range anchors {
		cx, cy, w, h := float64(at(0, j)), float64(at(1, j)), float64(at(2, j)), float64(at(3, j))
		if w <= 0 || h <= 0 {
			continue
		}
		best, label := 0.0, 0
		for c := range len(labels) {
			score := float64(at(4+c+boolInt(hasObjectness), j))
			if hasObjectness {
				score *= float64(at(4, j))
			}
			if score > best {
				best, label = score, c
			}
		}
		if len(labels) == 0 || best == 0 {
			continue
		}
		box := Box{int(math.Round(cx - w/2)), int(math.Round(cy - h/2)), int(math.Round(cx + w/2)), int(math.Round(cy + h/2))}
		out = append(out, Detection{Label: labels[label], Score: best, Box: box})
	}
	return out, nil
}

func plausible(chans, labels int) bool { return chans == 4+labels || chans == 5+labels }

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// NMS drops boxes that overlap a stronger one of the same label by more than iou.
func NMS(ds []Detection, iou float64) []Detection {
	byLabel := map[string][]Detection{}
	for _, d := range ds {
		byLabel[d.Label] = append(byLabel[d.Label], d)
	}
	labels := make([]string, 0, len(byLabel))
	for l := range byLabel {
		labels = append(labels, l)
	}
	sort.Strings(labels)
	out := make([]Detection, 0, len(ds))
	for _, l := range labels {
		list := byLabel[l]
		sort.SliceStable(list, func(i, j int) bool { return list[i].Score > list[j].Score })
		for len(list) > 0 {
			best := list[0]
			out = append(out, best)
			kept := list[:1]
			for _, d := range list[1:] {
				if best.Box.IoU(d.Box) <= iou {
					kept = append(kept, d)
				}
			}
			list = kept[1:]
		}
	}
	return out
}
