package motion

import (
	"cmp"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strconv"
	"testing"

	"aerie/internal/config"
)

type golden struct {
	Frames []struct {
		Boxes       [][4]int
		Calibrating bool
	}
	Masked []int
}

func defaults(w, h int, mask ...string) config.MotionConfig {
	on := true
	c := config.MotionConfig{Width: w, Height: h, Mask: mask, ImproveContrast: &on}
	c.ApplyDefaults()
	return c
}

// scene draws the same pictures as the reference generator did.
func scene(yield func([]byte) bool) {
	const w, h, n = 320, 180, 140
	s := uint32(1)
	for t := range n {
		f := make([]byte, w*h)
		for y := range h {
			for x := range w {
				s = (s*1103515245 + 12345) & 0x7FFFFFFF
				v := 40 + x*100/w + y*40/h + int(s>>16)%5
				if t >= 30 && t < 80 && x >= 20+4*(t-30) && x < 50+4*(t-30) && y >= 60 && y < 100 {
					v += 90
				}
				if t >= 50 && t < 70 && x >= 200 && x < 270 && y >= 110 && y < 170 {
					hole := x >= 212 && x < 258 && y >= 122 && y < 158
					inside := x >= 228 && x < 242 && y >= 134 && y < 146
					if !hole || inside {
						v += 80
					}
				}
				if t >= 90 && (x-250)*(x-250)+(y-50)*(y-50) < 900 {
					if t%2 == 1 {
						v -= 35
					} else {
						v += 60
					}
				}
				if t >= 110 {
					v += 70
				}
				f[y*w+x] = uint8(max(0, min(255, v)))
			}
		}
		if !yield(f) {
			return
		}
	}
}

func compare(t *testing.T, want golden, d *Detector, frames func(func([]byte) bool)) (boxes int) {
	var masked []int
	for i, m := range d.masked {
		if m {
			masked = append(masked, i)
		}
	}
	if !slices.Equal(masked, want.Masked) {
		t.Errorf("%d pixels masked, want %d", len(masked), len(want.Masked))
	}
	i, wrong := 0, 0
	frames(func(f []byte) bool {
		var got [][4]int
		for _, b := range d.Detect(f) {
			got = append(got, [4]int{b.X1, b.Y1, b.X2, b.Y2})
		}
		slices.SortFunc(got, func(a, b [4]int) int {
			return cmp.Or(cmp.Compare(a[0], b[0]), cmp.Compare(a[1], b[1]), cmp.Compare(a[2], b[2]), cmp.Compare(a[3], b[3]))
		})
		w := want.Frames[i]
		if !slices.Equal(got, w.Boxes) || d.Calibrating() != w.Calibrating {
			if wrong++; wrong <= 5 {
				t.Errorf("picture %d: %v %v, want %v %v", i, got, d.Calibrating(), w.Boxes, w.Calibrating)
			}
		}
		boxes += len(w.Boxes)
		i++
		return true
	})
	if i != len(want.Frames) {
		t.Errorf("%d pictures, want %d", i, len(want.Frames))
	}
	if wrong > 0 {
		t.Errorf("%d of %d pictures differ", wrong, i)
	}
	return boxes
}

// The detector must give the boxes recorded in the golden file.
func TestGoldenBoxes(t *testing.T) {
	b, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var want map[string]golden
	if err := json.Unmarshal(b, &want); err != nil {
		t.Fatal(err)
	}
	for name, mask := range map[string][]string{"plain": nil, "masked": {"0.7,0.1,0.95,0.12,0.8,0.5", "0,0.83,0.19,0.94,0.09,0.99,0,0.99"}} {
		t.Run(name, func(t *testing.T) {
			if n := compare(t, want[name], NewDetector(defaults(320, 180, mask...)), scene); n == 0 {
				t.Error("the scene has no motion")
			}
		})
	}
}

// Startup and light changes calibrate the average without producing events.
func TestDetectMotionSuppressesCalibration(t *testing.T) {
	const w, h = 160, 120
	d := NewDetector(defaults(w, h))
	frame := make([]byte, w*h)
	for i := range frame {
		frame[i] = 90
	}
	if boxes := d.DetectMotion(frame); len(boxes) != 0 || !d.Calibrating() {
		t.Fatalf("first calibrating frame reported boxes: %v", boxes)
	}
	for i := 0; i < 100 && d.Calibrating(); i++ {
		if boxes := d.DetectMotion(frame); len(boxes) != 0 {
			t.Fatalf("calibrating frame %d reported boxes: %v", i, boxes)
		}
	}
	if d.Calibrating() {
		t.Fatal("detector did not settle on a static picture")
	}
	for i := 0; i < 100 && !d.settled; i++ {
		if boxes := d.DetectMotion(frame); len(boxes) != 0 {
			t.Fatalf("settling frame %d reported boxes: %v", i, boxes)
		}
	}
	if !d.settled {
		t.Fatal("detector did not settle after calibration")
	}
	moved := append([]byte(nil), frame...)
	for y := 30; y < 80; y++ {
		for x := 40; x < 100; x++ {
			moved[y*w+x] = 200
		}
	}
	if boxes := d.DetectMotion(moved); len(boxes) == 0 {
		t.Fatal("settled detector missed a real change")
	}
}

// TestVideo compares on real video: MOTION_VIDEO=w,h,file.yuv,golden.json
func TestVideo(t *testing.T) {
	var w, h int
	var video, result string
	if n, _ := fmt.Sscanf(os.Getenv("MOTION_VIDEO"), "%d %d %s %s", &w, &h, &video, &result); n != 4 {
		t.Skip("MOTION_VIDEO is not set")
	}
	raw, err := os.ReadFile(video)
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(result)
	if err != nil {
		t.Fatal(err)
	}
	var want golden
	if err := json.Unmarshal(b, &want); err != nil {
		t.Fatal(err)
	}
	n := compare(t, want, NewDetector(defaults(w, h)), func(yield func([]byte) bool) {
		for size := w * h * 3 / 2; len(raw) >= size; raw = raw[size:] {
			if !yield(raw[:w*h]) {
				return
			}
		}
	})
	t.Log("pictures: " + strconv.Itoa(len(want.Frames)) + ", boxes: " + strconv.Itoa(n))
}

func BenchmarkDetect(b *testing.B) {
	d := NewDetector(defaults(640, 360))
	f := make([]byte, 640*360)
	for i := range f {
		f[i] = byte(i * 7)
	}
	for b.Loop() {
		d.Detect(f)
	}
}

// Something that never stops moving must still be reported.
func TestMotionReportedWhenNeverStill(t *testing.T) {
	d := NewDetector(config.MotionConfig{Width: 160, Height: 120, FrameHeight: 120, Threshold: 30, ContourArea: 10, FrameAlpha: 0.01, LightningThreshold: 0.8})
	still := make([]byte, 160*120)
	for range 100 {
		d.DetectMotion(still)
	}
	d.settled, d.settling = false, 0 // as right after calibrating
	reported := 0
	for i := range 3 * settleFrames {
		frame := make([]byte, len(still))
		x := 10 + (i%10)*12
		for y := 40; y < 70; y++ {
			for dx := range 20 {
				frame[y*160+x+dx] = 255
			}
		}
		if len(d.DetectMotion(frame)) > 0 {
			reported++
		}
	}
	if reported == 0 {
		t.Fatal("motion that never stops was never reported")
	}
}
