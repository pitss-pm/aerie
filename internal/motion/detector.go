// Package motion detects motion: it compares each picture with a slowly
// moving average and boxes the areas that differ.
package motion

import (
	"math"

	"aerie/internal/config"
)

// Box is an area in pixels of the analysed picture.
type Box struct{ X1, Y1, X2, Y2 int }

const contrastHistory = 50

// Detector holds one camera's state. It is not safe for concurrent use.
type Detector struct {
	cfg        config.MotionConfig
	srcW, srcH int
	w, h       int
	scale      float64
	masked     []bool

	avg         []float32
	moving      int // pictures in a row with motion
	calibrating bool
	settled     bool
	settling    int // pictures held back since calibration ended

	contrast  [contrastHistory][2]uint8
	contrastN int

	small, tmp, diff []uint8
	labels           []int8
	queue            []int
}

// NewDetector analyses pictures of cfg.Width by cfg.Height.
func NewDetector(cfg config.MotionConfig) *Detector {
	d := &Detector{cfg: cfg, srcW: cfg.Width, srcH: cfg.Height, h: cfg.FrameHeight, calibrating: true}
	d.w = max(d.h*d.srcW/d.srcH, 1)
	d.scale = float64(d.srcH) / float64(d.h)
	n := d.w * d.h
	d.avg = make([]float32, n)
	d.small, d.tmp, d.diff = make([]uint8, n), make([]uint8, n), make([]uint8, n)
	// One pixel of border all round, for tracing.
	d.labels = make([]int8, (d.w+2)*(d.h+2))
	for i := range d.contrast {
		d.contrast[i][1] = 255
	}
	d.masked = shrinkMask(drawMask(cfg.Mask, d.srcW, d.srcH), d.srcW, d.srcH, d.w, d.h)
	return d
}

// settleFrames is the most pictures held back after calibration: a few seconds
// at the usual rates.
const settleFrames = 15

// Calibrating is true until the average has settled, and again after a change
// of the whole picture, such as a camera switching to night vision.
func (d *Detector) Calibrating() bool { return d.calibrating }

// DetectMotion takes the next luma plane and returns motion boxes only once
// the average has settled. Frames while calibrating, and those after it until
// one is clean, still update the average but do not report motion, so startup
// and night-vision changes do not create false events. A scene that is never
// clean is reported all the same after settleFrames.
func (d *Detector) DetectMotion(luma []byte) []Box {
	boxes := d.Detect(luma)
	if d.Calibrating() {
		d.settled, d.settling = false, 0
		return nil
	}
	if !d.settled {
		d.settling++
		d.settled = len(boxes) == 0 || d.settling >= settleFrames
		return nil
	}
	return boxes
}

// Detect takes the luma plane of the next picture.
func (d *Detector) Detect(luma []byte) []Box {
	d.shrink(luma)
	if c := d.cfg.ImproveContrast; c == nil || *c {
		d.stretch()
	}
	for i, m := range d.masked {
		if m {
			d.small[i] = 0
		}
	}
	d.blur()
	for i, v := range d.small {
		a := int(math.RoundToEven(float64(d.avg[i])))
		diff := int(v) - min(a, 255)
		if diff < 0 {
			diff = -diff
		}
		d.diff[i] = 0
		if diff > d.cfg.Threshold {
			d.diff[i] = 1
		}
	}
	d.dilate()

	var boxes []Box
	total := 0.0
	d.contours(func(area float64, x1, y1, x2, y2 int) {
		total += area
		if area > float64(d.cfg.ContourArea) {
			at := func(v int) int { return int(float64(v) * d.scale) }
			boxes = append(boxes, Box{at(x1), at(y1), at(x2), at(y2)})
		}
	})
	share := total / float64(d.w*d.h)
	if share < 0.05 && len(boxes) <= 4 {
		d.calibrating = false
	}
	if share > d.cfg.LightningThreshold {
		d.calibrating = true
	}

	if len(boxes) > 0 {
		d.moving++
	} else {
		d.moving = 0
	}
	// Motion only joins the average once it has lasted.
	if len(boxes) == 0 || d.moving >= 10 {
		alpha := d.cfg.FrameAlpha
		if d.calibrating {
			alpha = 0.2
		}
		a, b := float32(alpha), float32(1-alpha)
		for i, v := range d.small {
			d.avg[i] = float32(float32(v)*a) + float32(d.avg[i]*b)
		}
	}
	return boxes
}

func (d *Detector) shrink(luma []byte) {
	fx, fy := 1/(float64(d.w)/float64(d.srcW)), 1/(float64(d.h)/float64(d.srcH))
	for y := range d.h {
		row := luma[min(int(float64(y)*fy), d.srcH-1)*d.srcW:]
		for x := range d.w {
			d.small[y*d.w+x] = row[min(int(float64(x)*fx), d.srcW-1)]
		}
	}
}

// stretch spreads the range between the 4th and 96th percentile, averaged
// over the last pictures, over the full scale.
func (d *Detector) stretch() {
	var hist [256]int
	for _, v := range d.small {
		hist[v]++
	}
	lo, hi := percentile(&hist, len(d.small), 0.04), percentile(&hist, len(d.small), 0.96)
	if lo >= hi {
		return
	}
	d.contrast[d.contrastN] = [2]uint8{lo, hi}
	d.contrastN = (d.contrastN + 1) % contrastHistory
	var sumLo, sumHi int
	for _, c := range d.contrast {
		sumLo, sumHi = sumLo+int(c[0]), sumHi+int(c[1])
	}
	avgLo, avgHi := float64(sumLo)/contrastHistory, float64(sumHi)/contrastHistory
	var table [256]uint8
	for v := range table {
		f := min(max(float64(v), avgLo), avgHi)
		table[v] = uint8(float64((f-avgLo)/(avgHi-avgLo)) * 255)
	}
	for i, v := range d.small {
		d.small[i] = table[v]
	}
}

// percentile interpolates like numpy and drops the fraction.
func percentile(hist *[256]int, n int, q float64) uint8 {
	at := q * float64(n-1)
	i := int(at)
	nth := func(k int) float64 {
		for v, c := range hist {
			if k -= c; k < 0 {
				return float64(v)
			}
		}
		return 255
	}
	a, b := nth(i), nth(min(i+1, n-1))
	return uint8(a + float64((b-a)*(at-float64(i))))
}

// The weights of a Gaussian of sigma 1 cut off at radius 1.
var (
	blurSide   = math.Exp(-0.5) / (math.Exp(-0.5) + 1 + math.Exp(-0.5))
	blurCentre = 1 / (math.Exp(-0.5) + 1 + math.Exp(-0.5))
)

// blur drops fractions after each direction, as scipy does for bytes. The
// conversions keep the compiler from fusing operations, which would round
// differently on some processors.
func (d *Detector) blur() {
	mix := func(a, b, c uint8) uint8 {
		return uint8(float64(float64(b)*blurCentre) + float64((float64(a)+float64(c))*blurSide))
	}
	w, h := d.w, d.h
	for y := range h {
		up, down := max(y-1, 0)*w, min(y+1, h-1)*w
		for x := range w {
			d.tmp[y*w+x] = mix(d.small[up+x], d.small[y*w+x], d.small[down+x])
		}
	}
	for y := range h {
		row := d.tmp[y*w : (y+1)*w]
		for x := range w {
			d.small[y*w+x] = mix(row[max(x-1, 0)], row[x], row[min(x+1, w-1)])
		}
	}
}

// dilate grows marked areas by one pixel each way, into labels.
func (d *Detector) dilate() {
	clear(d.labels)
	stride := d.w + 2
	for y := range d.h {
		for x := range d.w {
			if d.diff[y*d.w+x] == 0 {
				continue
			}
			for yy := max(y-1, 0); yy <= min(y+1, d.h-1); yy++ {
				for xx := max(x-1, 0); xx <= min(x+1, d.w-1); xx++ {
					d.labels[(yy+1)*stride+xx+1] = filled
				}
			}
		}
	}
}

const (
	inner   int8 = iota // background, possibly enclosed
	filled              // part of an area
	outside             // background that reaches the edge
	done                // part of an area that was reported
)

// contours reports the outermost areas: what their outline encloses, measured
// between pixel centres as OpenCV does, and their bounds.
func (d *Detector) contours(report func(area float64, x1, y1, x2, y2 int)) {
	stride := d.w + 2
	l := d.labels
	fill := func(from int, was, is int8, steps []int) {
		l[from] = is
		d.queue = append(d.queue[:0], from)
		for len(d.queue) > 0 {
			p := d.queue[len(d.queue)-1]
			d.queue = d.queue[:len(d.queue)-1]
			for _, s := range steps {
				if q := p + s; q >= 0 && q < len(l) && l[q] == was {
					l[q] = is
					d.queue = append(d.queue, q)
				}
			}
		}
	}
	around := []int{1, 1 + stride, stride, stride - 1, -1, -1 - stride, -stride, 1 - stride} // clockwise from the right
	fill(0, inner, outside, []int{1, stride, -1, -stride})
	for start, v := range l {
		if v != filled {
			continue
		}
		if l[start-1] != outside { // within a hole of another area
			fill(start, filled, done, around)
			continue
		}
		x1, y1 := start%stride, start/stride
		x2, y2 := x1, y1
		twice := 0
		// Walk the outline clockwise. The search for the next pixel starts
		// just after the one we came from.
		p, dir, first := start, 4, -1
		for {
			next, nd := -1, 0
			for i := 1; i <= 8; i++ {
				k := (dir + i) % 8
				if v := l[p+around[k]]; v == filled {
					next, nd = p+around[k], k
					break
				}
			}
			if next < 0 || p == start && nd == first {
				break
			}
			if first < 0 {
				first = nd
			}
			ax, ay, bx, by := p%stride, p/stride, next%stride, next/stride
			twice += ax*by - bx*ay
			x1, x2, y1, y2 = min(x1, bx), max(x2, bx), min(y1, by), max(y2, by)
			p, dir = next, (nd+4)%8
		}
		if twice < 0 {
			twice = -twice
		}
		report(float64(twice)/2, x1-1, y1-1, x2, y2)
		fill(start, filled, done, around)
	}
}
