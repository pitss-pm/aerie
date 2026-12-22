package node

import (
	"slices"
	"testing"

	"aerie/internal/detect"
)

func covers(boxes []detect.Box, a detect.Box) bool {
	return slices.ContainsFunc(boxes, func(r detect.Box) bool {
		return a.X1 >= r.X1 && a.Y1 >= r.Y1 && a.X2 <= r.X2 && a.Y2 <= r.Y2
	})
}

func inside(b detect.Box, w, h int) bool {
	return b.X1 >= 0 && b.Y1 >= 0 && b.X2 <= w && b.Y2 <= h && !b.Empty()
}

func TestRegionsCoverEachArea(t *testing.T) {
	const w, h = 640, 480
	areas := []detect.Box{
		{X1: 10, Y1: 20, X2: 110, Y2: 120},
		{X1: 300, Y1: 200, X2: 420, Y2: 260},
		{X1: 500, Y1: 380, X2: 560, Y2: 440},
	}
	got := regions(append([]detect.Box(nil), areas...), w, h)
	if len(got) != len(areas) {
		t.Fatalf("regions %+v", got)
	}
	for _, a := range areas {
		if !covers(got, a) {
			t.Errorf("area %+v is in no region %+v", a, got)
		}
	}
	for _, r := range got {
		if !inside(r, w, h) {
			t.Errorf("region %+v is outside %dx%d", r, w, h)
		}
	}
}

func TestRegionsStayInThePicture(t *testing.T) {
	const w, h = 640, 480
	for _, a := range []detect.Box{
		{X1: 0, Y1: 0, X2: 10, Y2: 10},
		{X1: 630, Y1: 470, X2: 640, Y2: 480},
		{X1: 0, Y1: 240, X2: 5, Y2: 245},
		{X1: 320, Y1: 0, X2: 325, Y2: 5},
	} {
		for _, r := range regions([]detect.Box{a}, w, h) {
			if !inside(r, w, h) {
				t.Errorf("region %+v for %+v is outside %dx%d", r, a, w, h)
			}
			if !covers([]detect.Box{r}, a) {
				t.Errorf("region %+v does not cover %+v", r, a)
			}
		}
	}
}

func TestRegionsLimitedToMaxRegions(t *testing.T) {
	const w, h = 1920, 1080
	var areas []detect.Box
	for i := range maxRegions * 3 {
		x, y := (i%4)*400+50, (i/4)*300+50
		areas = append(areas, detect.Box{X1: x, Y1: y, X2: x + 40, Y2: y + 40})
	}
	got := regions(areas, w, h)
	if len(got) != maxRegions {
		t.Fatalf("%d regions, want %d: %+v", len(got), maxRegions, got)
	}
	for _, r := range got {
		if !inside(r, w, h) {
			t.Errorf("region %+v is outside", r)
		}
	}
}

func TestRegionsSkipContainedAreas(t *testing.T) {
	big := detect.Box{X1: 100, Y1: 100, X2: 400, Y2: 400}
	small := detect.Box{X1: 150, Y1: 150, X2: 200, Y2: 200}
	got := regions([]detect.Box{small, big}, 800, 600)
	if len(got) != 1 {
		t.Fatalf("regions %+v", got)
	}
	if !covers(got, big) {
		t.Fatalf("region %+v does not cover %+v", got[0], big)
	}
}

func TestRegionsSkipEmptyAreas(t *testing.T) {
	if got := regions([]detect.Box{{X1: 10, Y1: 10, X2: 10, Y2: 20}, {}}, 640, 480); len(got) != 0 {
		t.Fatalf("regions %+v", got)
	}
}

func TestRegionsEnlargeSmallAreas(t *testing.T) {
	got := regions([]detect.Box{{X1: 100, Y1: 100, X2: 110, Y2: 110}}, 640, 480)
	if len(got) != 1 {
		t.Fatalf("regions %+v", got)
	}
	if r := got[0]; r.X2-r.X1 < regionMin || r.Y2-r.Y1 < regionMin {
		t.Fatalf("region %+v is smaller than %d", r, regionMin)
	}
}
