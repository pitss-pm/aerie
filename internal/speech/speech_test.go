package speech

import (
	"bytes"
	"context"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/bluenviron/gortsplib/v5"
	"github.com/bluenviron/gortsplib/v5/pkg/base"
	"github.com/bluenviron/gortsplib/v5/pkg/description"
	"github.com/bluenviron/gortsplib/v5/pkg/format"
	"github.com/pion/rtp"
)

// recordServer is an RTSP server that accepts a publisher (ANNOUNCE, SETUP,
// RECORD) and keeps the RTP packets it receives.
type recordServer struct {
	mu      sync.Mutex
	packets []*rtp.Packet
}

func (s *recordServer) OnAnnounce(*gortsplib.ServerHandlerOnAnnounceCtx) (*base.Response, error) {
	return &base.Response{StatusCode: base.StatusOK}, nil
}

func (s *recordServer) OnSetup(*gortsplib.ServerHandlerOnSetupCtx) (*base.Response, *gortsplib.ServerStream, error) {
	return &base.Response{StatusCode: base.StatusOK}, nil, nil
}

func (s *recordServer) OnRecord(ctx *gortsplib.ServerHandlerOnRecordCtx) (*base.Response, error) {
	ctx.Session.OnPacketRTPAny(func(_ *description.Media, _ format.Format, pkt *rtp.Packet) {
		// Keep a copy: the packet may be reused once the callback returns.
		p := *pkt
		p.Payload = append([]byte(nil), pkt.Payload...)
		s.mu.Lock()
		s.packets = append(s.packets, &p)
		s.mu.Unlock()
	})
	return &base.Response{StatusCode: base.StatusOK}, nil
}

// wait returns at least n packets, or fails after a few seconds.
func (s *recordServer) wait(t *testing.T, n int) []*rtp.Packet {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		s.mu.Lock()
		got := append([]*rtp.Packet(nil), s.packets...)
		s.mu.Unlock()
		if len(got) >= n {
			return got
		}
		if time.Now().After(deadline) {
			t.Fatalf("the server received %d packets, want %d", len(got), n)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// TestPlaySendsG711 checks that Play announces, sets up and records into a
// server, sending every byte it was given plus the trailing silence, with
// timestamps that advance by one packet each time, for both G.711 laws.
func TestPlaySendsG711(t *testing.T) {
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

			sound := make([]byte, 2*packet)
			for i := range sound {
				sound[i] = byte(i)
			}
			raw := "rtsp://" + srv.NetListener().Addr().String() + "/speaker"
			if err := Play(context.Background(), raw, sound, muLaw); err != nil {
				t.Fatal(err)
			}

			silence := byte(0xd5)
			if muLaw {
				silence = 0xff
			}
			want := append(append([]byte(nil), sound...), bytes.Repeat([]byte{silence}, rate/2)...)
			payloadType := uint8(8) // PCMA
			if muLaw {
				payloadType = 0 // PCMU
			}
			packets := h.wait(t, len(want)/packet)
			var got []byte
			for i, p := range packets {
				if wantStamp := uint32(i * packet); p.Timestamp != wantStamp {
					t.Fatalf("packet %d has timestamp %d, want %d", i, p.Timestamp, wantStamp)
				}
				if p.PayloadType != payloadType {
					t.Fatalf("packet %d has payload type %d, want %d", i, p.PayloadType, payloadType)
				}
				got = append(got, p.Payload...)
			}
			if !bytes.Equal(got, want) {
				t.Fatalf("the server got %d bytes, want %d (first difference at %d)",
					len(got), len(want), firstDifference(got, want))
			}
		})
	}
}

func firstDifference(a, b []byte) int {
	for i := 0; i < len(a) && i < len(b); i++ {
		if a[i] != b[i] {
			return i
		}
	}
	return min(len(a), len(b))
}

// TestPlayNothingListening checks that Play reports a connection it cannot make.
func TestPlayNothingListening(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close() // the port is free again, and nothing listens on it

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := Play(ctx, "rtsp://"+addr+"/speaker", []byte{1, 2, 3}, false); err == nil {
		t.Fatal("Play succeeded with nothing listening")
	}
}

// writeScript writes an executable shell script.
func writeScript(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
}

// TestSynthesize uses fake espeak and ffmpeg scripts: espeak must read the
// text from stdin (never from its arguments), ffmpeg gets what espeak wrote,
// and each program's failure is reported.
func TestSynthesize(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake espeak and ffmpeg are shell scripts")
	}

	// success writes both fakes in dir and returns their paths.
	success := func(t *testing.T) (dir, espeak, ffmpeg string, wav, encoded []byte) {
		t.Helper()
		dir = t.TempDir()
		espeak, ffmpeg = filepath.Join(dir, "espeak-ng"), filepath.Join(dir, "ffmpeg")
		wav, encoded = []byte("fake wav from espeak"), []byte{0x11, 0x22, 0x33, 0x44}
		if err := os.WriteFile(filepath.Join(dir, "espeak.out"), wav, 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "ffmpeg.out"), encoded, 0o644); err != nil {
			t.Fatal(err)
		}
		writeScript(t, espeak, `dir=$(dirname "$0")
printf '%s\n' "$@" > "$dir/espeak.args"
cat > "$dir/espeak.stdin"
cat "$dir/espeak.out"
`)
		writeScript(t, ffmpeg, `dir=$(dirname "$0")
printf '%s\n' "$@" > "$dir/ffmpeg.args"
cat > "$dir/ffmpeg.stdin"
cat "$dir/ffmpeg.out"
`)
		return dir, espeak, ffmpeg, wav, encoded
	}

	t.Run("text goes on stdin", func(t *testing.T) {
		dir, espeak, ffmpeg, wav, encoded := success(t)
		const text = "hello\nsecond line"
		got, err := Synthesize(context.Background(), espeak, ffmpeg, "hi", text, false)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, encoded) {
			t.Fatalf("Synthesize returned %v, want %v", got, encoded)
		}

		args, err := os.ReadFile(filepath.Join(dir, "espeak.args"))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(args), text) || strings.Contains(string(args), "hello") {
			t.Fatalf("the text was passed as an argument: %q", args)
		}
		if !strings.Contains(string(args), "-v\nhi\n") {
			t.Fatalf("espeak was not given the voice: %q", args)
		}

		stdin, err := os.ReadFile(filepath.Join(dir, "espeak.stdin"))
		if err != nil {
			t.Fatal(err)
		}
		if string(stdin) != text {
			t.Fatalf("espeak read %q from stdin, want %q", stdin, text)
		}

		ffmpegIn, err := os.ReadFile(filepath.Join(dir, "ffmpeg.stdin"))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(ffmpegIn, wav) {
			t.Fatalf("ffmpeg read %q, want espeak's output %q", ffmpegIn, wav)
		}
	})

	t.Run("espeak error", func(t *testing.T) {
		dir := t.TempDir()
		espeak, ffmpeg := filepath.Join(dir, "espeak-ng"), filepath.Join(dir, "ffmpeg")
		writeScript(t, espeak, "echo 'no such voice' >&2\nexit 1\n")
		writeScript(t, ffmpeg, "exit 0\n")
		_, err := Synthesize(context.Background(), espeak, ffmpeg, "en", "hello", false)
		if err == nil || !strings.Contains(err.Error(), "espeak-ng") || !strings.Contains(err.Error(), "no such voice") {
			t.Fatalf("got %v, want an espeak-ng error with its message", err)
		}
	})

	t.Run("ffmpeg error", func(t *testing.T) {
		dir := t.TempDir()
		espeak, ffmpeg := filepath.Join(dir, "espeak-ng"), filepath.Join(dir, "ffmpeg")
		writeScript(t, espeak, "printf 'wav'\n")
		writeScript(t, ffmpeg, "echo 'bad pipe' >&2\nexit 1\n")
		_, err := Synthesize(context.Background(), espeak, ffmpeg, "en", "hello", false)
		if err == nil || !strings.Contains(err.Error(), "ffmpeg") || !strings.Contains(err.Error(), "bad pipe") {
			t.Fatalf("got %v, want an ffmpeg error with its message", err)
		}
	})

	t.Run("nothing to say", func(t *testing.T) {
		dir := t.TempDir()
		espeak, ffmpeg := filepath.Join(dir, "espeak-ng"), filepath.Join(dir, "ffmpeg")
		writeScript(t, espeak, "printf 'wav'\n")
		writeScript(t, ffmpeg, "cat > /dev/null\nexit 0\n")
		_, err := Synthesize(context.Background(), espeak, ffmpeg, "en", "hello", false)
		if err == nil || !strings.Contains(err.Error(), "nothing to say") {
			t.Fatalf("got %v, want nothing to say", err)
		}
	})
}
