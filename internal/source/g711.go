package source

import (
	"bufio"
	"context"
	"io"
	"os/exec"
	"strconv"
	"time"

	"github.com/bluenviron/gortsplib/v5/pkg/format"
	"github.com/bluenviron/mediacommon/v2/pkg/codecs/mpeg4audio"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/mpegts"
	tscodecs "github.com/bluenviron/mediacommon/v2/pkg/formats/mpegts/codecs"
	"github.com/pion/rtp"
)

const (
	// aacRate is the rate sound is encoded at; browsers take it everywhere.
	aacRate = 16000
	// aacSamples are in every AAC frame.
	aacSamples = 1024
)

// aacClock times encoded frames: they follow one another from the time of the
// first sound heard, and jump when the camera's own time moved away, as after
// lost packets.
type aacClock struct {
	base, frames int64
	set          bool
}

// next returns the 90 kHz time of the next frame, heard being that of the
// newest sound given to the encoder.
func (c *aacClock) next(heard int64) int64 {
	pts := c.base + c.frames*aacSamples*90000/aacRate
	if !c.set || heard-pts > 90000 || pts-heard > 90000 {
		c.base, c.frames, c.set, pts = heard, 0, true, heard
	}
	c.frames++
	return pts
}

// addG711 adds the camera's G.711 sound as an AAC track, encoded by ffmpeg
// over pipes. It returns how to stop the encoder, and what to give each packet
// with its 90 kHz time.
func (m *tsMuxer) addG711(ctx context.Context, f *format.G711, ffmpeg string) (stop func(), encode func(*rtp.Packet, int64), err error) {
	law := "alaw"
	if f.MULaw {
		law = "mulaw"
	}
	ctx, cancel := context.WithCancel(ctx)
	cmd := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-loglevel", "error",
		"-probesize", "32", "-analyzeduration", "0", "-f", law, "-ar", strconv.Itoa(f.SampleRate), "-ac", strconv.Itoa(f.ChannelCount), "-i", "pipe:0",
		"-c:a", "aac", "-b:a", "32k", "-ac", "1", "-ar", strconv.Itoa(aacRate), "-flush_packets", "1", "-f", "adts", "pipe:1")
	cmd.Env, cmd.Dir, cmd.WaitDelay = ffmpegEnv(), "/", time.Second
	in, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, nil, err
	}
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, nil, err
	}

	track := &mpegts.Track{Codec: &tscodecs.MPEG4Audio{Config: mpeg4audio.AudioSpecificConfig{
		Type: mpeg4audio.ObjectTypeAACLC, SampleRate: aacRate, ChannelConfig: 1, ChannelCount: 1,
	}}}
	m.tracks = append(m.tracks, track)

	type sound struct {
		pts  int64
		data []byte
	}
	queue := make(chan sound, 100)
	heard := make(chan int64, 1) // the newest time given to the encoder
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case s := <-queue:
				select {
				case <-heard:
				default:
				}
				heard <- s.pts
				if _, err := in.Write(s.data); err != nil {
					return
				}
			}
		}
	}()
	done := make(chan struct{})
	go func() {
		defer close(done)
		var clock aacClock
		var last int64
		r := bufio.NewReader(out)
		for {
			au, err := readADTS(r)
			if err != nil {
				return
			}
			select {
			case last = <-heard:
			default:
			}
			pts := clock.next(last)
			m.mu.Lock()
			if m.tw != nil {
				if err := m.tw.WriteMPEG4Audio(track, pts, [][]byte{au}); err != nil && m.err == nil {
					m.err = err
				}
			}
			m.mu.Unlock()
		}
	}()

	stop = func() {
		cancel()
		<-done
		cmd.Wait()
	}
	return stop, func(pkt *rtp.Packet, pts int64) {
		select {
		case queue <- sound{pts, append([]byte(nil), pkt.Payload...)}:
		default: // the encoder is behind: drop rather than delay the video
		}
	}, nil
}

// readADTS returns the next AAC frame of an ADTS stream, without its header.
func readADTS(r *bufio.Reader) ([]byte, error) {
	h, err := r.Peek(7)
	if err != nil {
		return nil, err
	}
	n := int(h[3]&3)<<11 | int(h[4])<<3 | int(h[5])>>5
	skip := 7
	if h[1]&1 == 0 {
		skip = 9 // with a checksum
	}
	if h[0] != 0xff || h[1]&0xf0 != 0xf0 || n <= skip {
		return nil, io.ErrUnexpectedEOF
	}
	b := make([]byte, n)
	if _, err := io.ReadFull(r, b); err != nil {
		return nil, err
	}
	return b[skip:], nil
}
