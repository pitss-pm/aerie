package live

import (
	"testing"
	"time"

	"github.com/bluenviron/mediacommon/v2/pkg/formats/fmp4"
)

// Keyframes are where a player may start, and a cut named in milliseconds
// still finds the keyframe it means.
func TestKeyframesAndPart(t *testing.T) {
	c := &Clip{}
	for i := range 10 {
		dts := int64(i) * 3600
		if i == 5 {
			dts = 18001 // a keyframe that is not on a whole millisecond
		}
		c.frames = append(c.frames, frame{dts: dts, sample: &fmp4.Sample{IsNonSyncSample: i%5 != 0}})
	}
	ks := c.Keyframes(400 * time.Millisecond)
	if len(ks) != 2 || ks[0] != 0 || ks[1].Milliseconds() != 200 {
		t.Fatalf("keyframes %v", ks)
	}
	// 190 ms falls before the second keyframe, 200 ms names it: the frames
	// before it are dropped, so the part is smaller.
	before, err := c.Part(400*time.Millisecond, 190*time.Millisecond, 400*time.Millisecond, 0)
	if err != nil {
		t.Fatal(err)
	}
	at, err := c.Part(400*time.Millisecond, 200*time.Millisecond, 400*time.Millisecond, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(at) >= len(before) {
		t.Fatalf("the keyframe was not found: %d >= %d", len(at), len(before))
	}
}
