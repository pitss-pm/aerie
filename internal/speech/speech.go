// Package speech turns text into sound and plays it through a camera's
// speaker.
package speech

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"github.com/bluenviron/gortsplib/v5"
	"github.com/bluenviron/gortsplib/v5/pkg/base"
	"github.com/bluenviron/gortsplib/v5/pkg/description"
	"github.com/bluenviron/gortsplib/v5/pkg/format"
)

// MaxText bounds what is spoken at once, in characters.
const MaxText = 300

// Voices are the languages offered.
var Voices = []string{"en", "en-us", "hi"}

// rate and packet are those of G.711 telephony: 20 ms per packet.
const (
	rate   = 8000
	packet = rate / 50
)

// Synthesize speaks text with espeak-ng and returns it as raw G.711 at 8 kHz,
// A-law or mu-law. Both programs only use pipes; no file is written.
func Synthesize(ctx context.Context, espeak, ffmpeg, voice, text string, muLaw bool) ([]byte, error) {
	say := exec.CommandContext(ctx, espeak, "-v", voice, "-s", "145", "--stdin", "--stdout")
	say.Stdin = strings.NewReader(text) // never an argument, so it cannot be taken for an option
	var wav, complaint bytes.Buffer
	say.Stdout, say.Stderr = &wav, &complaint
	if err := say.Run(); err != nil {
		return nil, fmt.Errorf("espeak-ng: %w: %s", err, strings.TrimSpace(complaint.String()))
	}
	law := "alaw"
	if muLaw {
		law = "mulaw"
	}
	enc := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
		"-ac", "1", "-ar", "8000", "-f", law, "pipe:1")
	var out bytes.Buffer
	enc.Stdin, enc.Stdout, enc.Stderr = &wav, &out, &complaint
	if err := enc.Run(); err != nil {
		return nil, fmt.Errorf("ffmpeg: %w: %s", err, strings.TrimSpace(complaint.String()))
	}
	if out.Len() == 0 {
		return nil, errors.New("nothing to say")
	}
	return out.Bytes(), nil
}

// Format asks the camera at raw which G.711 it uses: true for mu-law.
func Format(raw string) (muLaw bool, err error) {
	u, err := base.ParseURL(raw)
	if err != nil {
		return false, err
	}
	tcp := gortsplib.ProtocolTCP
	c := gortsplib.Client{Scheme: u.Scheme, Host: u.Host, Protocol: &tcp, ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second}
	if err := c.Start(); err != nil {
		return false, err
	}
	defer c.Close()
	desc, _, err := c.Describe(u)
	if err != nil {
		return false, err
	}
	var g *format.G711
	if desc.FindFormat(&g) == nil {
		return false, errors.New("the camera has no G.711 sound")
	}
	return g.MULaw, nil
}

// Play sends raw G.711 to the camera at raw, as fast as it is heard. It
// announces an audio stream to the camera and records into it, which cameras
// with a speaker play.
func Play(ctx context.Context, raw string, sound []byte, muLaw bool) error {
	f := &format.G711{PayloadTyp: 8, SampleRate: rate, ChannelCount: 1}
	silence := byte(0xd5)
	if muLaw {
		f.PayloadTyp, f.MULaw, silence = 0, true, 0xff
	}
	media := &description.Media{Type: description.MediaTypeAudio, Formats: []format.Format{f}}
	tcp := gortsplib.ProtocolTCP
	c := gortsplib.Client{Protocol: &tcp, ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second}
	if err := c.StartRecording(raw, &description.Session{Medias: []*description.Media{media}}); err != nil {
		return err
	}
	defer c.Close()
	enc, err := f.CreateEncoder()
	if err != nil {
		return err
	}
	// Half a second of silence after it, so that the end is not cut off.
	sound = append(append([]byte(nil), sound...), bytes.Repeat([]byte{silence}, rate/2)...)
	tick := time.NewTicker(20 * time.Millisecond)
	defer tick.Stop()
	var stamp uint32
	for len(sound) > 0 {
		chunk := sound[:min(packet, len(sound))]
		sound = sound[len(chunk):]
		pkts, err := enc.Encode(chunk)
		if err != nil {
			return err
		}
		for _, p := range pkts {
			p.Timestamp = stamp
			if err := c.WritePacketRTP(media, p); err != nil {
				return err
			}
		}
		stamp += uint32(len(chunk))
		select {
		case <-tick.C:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}
