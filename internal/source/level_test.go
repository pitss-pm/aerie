package source

import (
	"bufio"
	"bytes"
	"io"
	"testing"
)

// TestG711Sample checks the decoder against the G.711 tables: each byte is
// decoded to a 16-bit PCM value, here divided by 32768.
func TestG711Sample(t *testing.T) {
	cases := []struct {
		name  string
		b     byte
		muLaw bool
		want  int // 16-bit PCM, from the ITU G.711 decoding tables
	}{
		{"a-law min", 0x00, false, -5504},
		{"a-law -max", 0x2a, false, -32256},
		{"a-law -8", 0x55, false, -8},
		{"a-law -848", 0x7f, false, -848},
		{"a-law +5504", 0x80, false, 5504},
		{"a-law +max", 0xaa, false, 32256},
		{"a-law +8", 0xd5, false, 8},
		{"a-law +848", 0xff, false, 848},

		{"mu-law -max", 0x00, true, -32124},
		{"mu-law -5372", 0x2a, true, -5372},
		{"mu-law -716", 0x55, true, -716},
		{"mu-law silence", 0x7f, true, 0},
		{"mu-law +max", 0x80, true, 32124},
		{"mu-law +5372", 0xaa, true, 5372},
		{"mu-law +716", 0xd5, true, 716},
		{"mu-law silence 2", 0xff, true, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got, want := g711Sample(c.b, c.muLaw), float64(c.want)/32768; got != want {
				t.Fatalf("g711Sample(%#02x, muLaw=%v) = %v, want %v", c.b, c.muLaw, got, want)
			}
		})
	}
}

// TestLoudness maps mean squares to 0-100: -60 dB is 0, full scale is 100,
// and anything outside is clamped.
func TestLoudness(t *testing.T) {
	cases := []struct {
		meanSquare float64
		want       int
	}{
		{0, 0},
		{-1, 0},
		{1e-6, 0},   // exactly -60 dB
		{1e-7, 0},   // below -60 dB
		{0.001, 50}, // -30 dB
		{0.01, 67},  // -20 dB
		{1, 100},
		{2, 100}, // above full scale
	}
	for _, c := range cases {
		if got := loudness(c.meanSquare); got != c.want {
			t.Errorf("loudness(%v) = %d, want %d", c.meanSquare, got, c.want)
		}
	}
}

// TestMeterReportsOncePerWindow checks that a meter only reports after a whole
// window, and starts counting again from zero.
func TestMeterReportsOncePerWindow(t *testing.T) {
	var got []int
	m := &meter{window: 4, report: func(level int) { got = append(got, level) }}
	// 0xaa is full-scale positive A-law, 0xd5 is near silence.
	m.add([]byte{0xaa, 0xaa, 0xaa})
	if len(got) != 0 {
		t.Fatalf("reported before the window filled: %v", got)
	}
	m.add([]byte{0xaa})
	if len(got) != 1 || got[0] != 100 {
		t.Fatalf("after one window: %v, want [100]", got)
	}
	m.add([]byte{0xd5, 0xd5, 0xd5, 0xd5})
	if len(got) != 2 || got[1] != 0 {
		t.Fatalf("after a silent window: %v, want [100 0]", got)
	}
	m.add([]byte{0xaa, 0xaa, 0xaa, 0xaa})
	if len(got) != 3 || got[2] != 100 {
		t.Fatalf("after another loud window: %v, want [100 0 100]", got)
	}
}

// TestAACClock checks that frames follow one another, and that a jump in the
// sound's own time resynchronises them.
func TestAACClock(t *testing.T) {
	const frame = aacSamples * 90000 / aacRate // 5760
	var c aacClock

	if got := c.next(90000); got != 90000 {
		t.Fatalf("first frame at %d, want 90000", got)
	}
	if got := c.next(90000); got != 90000+frame {
		t.Fatalf("second frame at %d, want %d", got, 90000+frame)
	}
	if got := c.next(90000); got != 90000+2*frame {
		t.Fatalf("third frame at %d, want %d", got, 90000+2*frame)
	}
	// Exactly a second of drift is still followed.
	if got := c.next(90000 + 2*frame + 90000); got != 90000+3*frame {
		t.Fatalf("a second of drift jumped: %d, want %d", got, 90000+3*frame)
	}
	// More than that is a jump: the clock restarts from what was heard.
	jump := int64(90000 + 4*frame + 90001) // the next frame would be 90000+4*frame
	if got := c.next(jump); got != jump {
		t.Fatalf("forward jump: %d, want %d", got, jump)
	}
	if got := c.next(jump); got != jump+frame {
		t.Fatalf("after forward jump: %d, want %d", got, jump+frame)
	}
	// And backwards too, as when the camera restarts its clock.
	if got := c.next(0); got != 0 {
		t.Fatalf("backward jump: %d, want 0", got)
	}
	if got := c.next(0); got != frame {
		t.Fatalf("after backward jump: %d, want %d", got, frame)
	}
}

// adtsFrame builds one ADTS frame: header (7 bytes, or 9 with a checksum),
// then the payload.
func adtsFrame(payload []byte, checksum bool) []byte {
	hdr := 7
	protection := byte(1)
	if checksum {
		hdr, protection = 9, 0
	}
	n := hdr + len(payload)
	b := make([]byte, hdr, n)
	b[0] = 0xff
	b[1] = 0xf0 | protection
	b[2] = 0x50
	b[3] = byte(n>>11) & 0x03
	b[4] = byte(n >> 3)
	b[5] = byte(n&0x07)<<5 | 0x1f
	b[6] = 0xfc
	return append(b, payload...)
}

// TestReadADTS reads frames with and without a checksum, and stops on garbage.
func TestReadADTS(t *testing.T) {
	payload := []byte{0xde, 0xad, 0xbe, 0xef}
	for _, checksum := range []bool{false, true} {
		name := "no checksum"
		if checksum {
			name = "checksum"
		}
		t.Run(name, func(t *testing.T) {
			r := bufio.NewReader(bytes.NewReader(append(adtsFrame(payload, checksum), adtsFrame([]byte{1, 2}, checksum)...)))
			for i, want := range [][]byte{payload, {1, 2}} {
				got, err := readADTS(r)
				if err != nil {
					t.Fatalf("frame %d: %v", i, err)
				}
				if !bytes.Equal(got, want) {
					t.Fatalf("frame %d = %x, want %x", i, got, want)
				}
			}
		})
	}

	garbage := []struct {
		name string
		data []byte
		want error
	}{
		{"empty", nil, io.EOF},
		{"no sync", bytes.Repeat([]byte{0x00}, 10), io.ErrUnexpectedEOF},
		{"header only", adtsFrame(nil, false), io.ErrUnexpectedEOF},
		{"truncated", adtsFrame(payload, false)[:9], io.ErrUnexpectedEOF},
	}
	for _, g := range garbage {
		t.Run(g.name, func(t *testing.T) {
			if _, err := readADTS(bufio.NewReader(bytes.NewReader(g.data))); err != g.want {
				t.Fatalf("readADTS = %v, want %v", err, g.want)
			}
		})
	}
}
