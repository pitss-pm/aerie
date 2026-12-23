package speech

import (
	"bytes"
	"testing"

	"github.com/bluenviron/gortsplib/v5"
)

// TestEncode checks G.711 encoding of little-endian 16-bit PCM for both laws.
func TestEncode(t *testing.T) {
	tests := []struct {
		name  string
		pcm   []byte
		muLaw bool
		want  []byte
	}{
		{"A-law silence", []byte{0x00, 0x00}, false, []byte{0xd5}},
		{"mu-law silence", []byte{0x00, 0x00}, true, []byte{0xff}},
		{"A-law full positive", []byte{0xff, 0x7f}, false, []byte{0xaa}},
		{"mu-law full positive", []byte{0xff, 0x7f}, true, []byte{0x80}},
		{"A-law full negative", []byte{0x00, 0x80}, false, []byte{0x2a}},
		{"mu-law full negative", []byte{0x00, 0x80}, true, []byte{0x00}},
		{"A-law 1000", []byte{0xe8, 0x03}, false, []byte{0xfa}},
		{"mu-law 1000", []byte{0xe8, 0x03}, true, []byte{0xce}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Encode(tt.pcm, tt.muLaw)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, tt.want) {
				t.Fatalf("Encode(% x, %v) = % x, want % x", tt.pcm, tt.muLaw, got, tt.want)
			}
		})
	}
}

// TestEncodeDropsOddByte checks that a trailing byte without its pair is
// ignored, as 16-bit samples need two bytes.
func TestEncodeDropsOddByte(t *testing.T) {
	for _, muLaw := range []bool{false, true} {
		even, err := Encode([]byte{0xff, 0x7f}, muLaw)
		if err != nil {
			t.Fatal(err)
		}
		odd, err := Encode([]byte{0xff, 0x7f, 0x12}, muLaw)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(odd, even) {
			t.Fatalf("muLaw %v: Encode with an odd byte = % x, want the even result % x", muLaw, odd, even)
		}
	}
}

// TestTalkerSendsG711 opens a Talker against a gortsplib server and checks that
// Write sends the G.711 bytes as 20 ms packets, in order, with advancing
// timestamps and the payload type of the chosen law.
func TestTalkerSendsG711(t *testing.T) {
	for _, muLaw := range []bool{false, true} {
		name := "A-law"
		if muLaw {
			name = "mu-law"
		}
		t.Run(name, func(t *testing.T) {
			h := &recordServer{}
			srv := &gortsplib.Server{Handler: h, RTSPAddress: "127.0.0.1:0"}
			if err := srv.Start(); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(srv.Close)

			raw := "rtsp://" + srv.NetListener().Addr().String() + "/speaker"
			talk, err := Open(raw, muLaw)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(talk.Close)
			if talk.MuLaw != muLaw {
				t.Fatalf("Talker.MuLaw = %v, want %v", talk.MuLaw, muLaw)
			}

			// Two full packets and a short last one.
			sound := make([]byte, 2*packet+7)
			for i := range sound {
				sound[i] = byte(i*13 + 3)
			}
			if err := talk.Write(sound); err != nil {
				t.Fatal(err)
			}

			packets := h.wait(t, 3)
			payloadType := uint8(8) // PCMA
			if muLaw {
				payloadType = 0 // PCMU
			}
			wantLengths := []int{packet, packet, 7}
			var got []byte
			for i, p := range packets[:3] {
				if want := uint32(i * packet); p.Timestamp != want {
					t.Fatalf("packet %d has timestamp %d, want %d", i, p.Timestamp, want)
				}
				if p.PayloadType != payloadType {
					t.Fatalf("packet %d has payload type %d, want %d", i, p.PayloadType, payloadType)
				}
				if len(p.Payload) != wantLengths[i] {
					t.Fatalf("packet %d has %d bytes, want %d", i, len(p.Payload), wantLengths[i])
				}
				got = append(got, p.Payload...)
			}
			if !bytes.Equal(got, sound) {
				t.Fatalf("the server got % x, want % x", got, sound)
			}
		})
	}
}
