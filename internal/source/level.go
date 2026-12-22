package source

import "math"

// g711Sample decodes one G.711 byte to a sample between -1 and 1.
func g711Sample(b byte, muLaw bool) float64 {
	var v int
	if muLaw {
		b = ^b
		v = (int(b&0x0f)<<3 + 0x84) << (b >> 4 & 7)
		v -= 0x84
	} else {
		b ^= 0x55
		v = int(b&0x0f) << 4
		if seg := int(b >> 4 & 7); seg == 0 {
			v += 8
		} else {
			v = (v + 0x108) << (seg - 1)
		}
		b ^= 0x80 // A-law's sign bit is set for positive values
	}
	if b&0x80 != 0 {
		v = -v
	}
	return float64(v) / 32768
}

// loudness turns a mean square into 0 to 100: -60 dB of full scale or less is
// 0, full scale 100.
func loudness(meanSquare float64) int {
	if meanSquare <= 0 {
		return 0
	}
	db := 10 * math.Log10(meanSquare)
	return int(math.Round(max(0, min(100, (db+60)*100/60))))
}

// meter reports the loudness of G.711 sound, a quarter of a second at a time.
type meter struct {
	muLaw  bool
	window int // samples
	sum    float64
	n      int
	report func(level int)
}

func (m *meter) add(payload []byte) {
	for _, b := range payload {
		s := g711Sample(b, m.muLaw)
		m.sum += s * s
		if m.n++; m.n >= m.window {
			m.report(loudness(m.sum / float64(m.n)))
			m.sum, m.n = 0, 0
		}
	}
}
