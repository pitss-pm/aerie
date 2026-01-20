package motion

import (
	"math"
	"slices"
	"strconv"
	"strings"
)

// polygon reads "x,y,x,y,...", either as fractions of the picture or, as
// older files have it, in pixels.
func polygon(s string, w, h int) [][2]int {
	var v []float64
	for _, f := range strings.Split(s, ",") {
		n, err := strconv.ParseFloat(strings.TrimSpace(f), 64)
		if err != nil || math.IsNaN(n) || n < 0 {
			return nil
		}
		v = append(v, n)
	}
	if len(v) < 6 || len(v)%2 != 0 {
		return nil
	}
	if slices.Max(v) > 1 {
		for i := range v {
			v[i] = math.Round(v[i]/float64([2]int{w, h}[i%2])*1000) / 1000
		}
	}
	if slices.Max(v) > 1 {
		return nil // outside the picture
	}
	var out [][2]int
	for i := 0; i < len(v); i += 2 {
		out = append(out, [2]int{int(v[i] * float64(w)), int(v[i+1] * float64(h))})
	}
	return out
}

// ValidMask tells whether a mask can be used for a picture of this size.
func ValidMask(s string, w, h int) bool { return polygon(s, w, h) != nil }

// drawMask marks the pixels inside the polygons, outlines included.
func drawMask(masks []string, w, h int) []bool {
	out := make([]bool, w*h)
	set := func(x, y int) {
		if x >= 0 && x < w && y >= 0 && y < h {
			out[y*w+x] = true
		}
	}
	for _, m := range masks {
		pts := polygon(m, w, h)
		for y := range h {
			var xs []float64
			for i, a := range pts {
				b := pts[(i+1)%len(pts)]
				if a[1] > b[1] {
					a, b = b, a
				}
				if y >= a[1] && y < b[1] {
					xs = append(xs, float64(a[0])+float64(b[0]-a[0])*float64(y-a[1])/float64(b[1]-a[1]))
				}
			}
			slices.Sort(xs)
			for i := 0; i+1 < len(xs); i += 2 {
				for x := int(math.Ceil(xs[i])); x <= int(xs[i+1]); x++ {
					set(x, y)
				}
			}
		}
		for i, a := range pts {
			b := pts[(i+1)%len(pts)]
			n := max(abs(b[0]-a[0]), abs(b[1]-a[1]))
			for k := range n + 1 {
				t := float64(k) / float64(max(n, 1))
				set(int(math.Round(float64(a[0])+float64(b[0]-a[0])*t)), int(math.Round(float64(a[1])+float64(b[1]-a[1])*t)))
			}
		}
	}
	return out
}

// shrinkMask keeps the pixels whose whole source area is masked.
func shrinkMask(m []bool, sw, sh, w, h int) []bool {
	out := make([]bool, w*h)
	fx, fy := float64(sw)/float64(w), float64(sh)/float64(h)
	overlap := func(i int, lo, hi float64) float64 { return min(float64(i+1), hi) - max(float64(i), lo) }
	for y := range h {
		for x := range w {
			x1, x2, y1, y2 := float64(x)*fx, float64(x+1)*fx, float64(y)*fy, float64(y+1)*fy
			open := 0.0
			for sy := int(y1); sy < min(int(math.Ceil(y2)), sh); sy++ {
				for sx := int(x1); sx < min(int(math.Ceil(x2)), sw); sx++ {
					if !m[sy*sw+sx] {
						open += overlap(sx, x1, x2) * overlap(sy, y1, y2)
					}
				}
			}
			out[y*w+x] = open/(fx*fy)*255 <= 0.5
		}
	}
	return out
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
