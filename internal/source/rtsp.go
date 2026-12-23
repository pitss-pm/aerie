package source

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"time"

	"github.com/bluenviron/gortsplib/v5"
	"github.com/bluenviron/gortsplib/v5/pkg/base"
	"github.com/bluenviron/gortsplib/v5/pkg/description"
	"github.com/bluenviron/gortsplib/v5/pkg/format"
	"github.com/bluenviron/gortsplib/v5/pkg/format/rtph264"
	"github.com/bluenviron/gortsplib/v5/pkg/format/rtph265"
	"github.com/bluenviron/mediacommon/v2/pkg/codecs/h264"
	"github.com/bluenviron/mediacommon/v2/pkg/codecs/h265"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/mpegts"
	tscodecs "github.com/bluenviron/mediacommon/v2/pkg/formats/mpegts/codecs"
	"github.com/pion/rtp"
)

// RTSP reads H.264 or H.265 (and optionally AAC) natively, without ffmpeg,
// and muxes MPEG-TS in memory. This is what Android nodes use.
type RTSP struct {
	URL       string
	Transport string
	Audio     bool
	// FFmpegPath encodes G.711 sound, which players cannot take, as AAC.
	FFmpegPath string
	// OnSound, when set, is told how loud the camera is, 0 to 100, four times
	// a second. Only G.711 sound is measured.
	OnSound func(level int)
	log     *slog.Logger
}

func (r *RTSP) Kind() string { return "rtsp" }

// Run reads the camera until ctx ends or the session fails.
func (r *RTSP) Run(ctx context.Context, w io.Writer) error {
	u, err := base.ParseURL(r.URL)
	if err != nil {
		return fmt.Errorf("invalid url: %w", err)
	}
	c := gortsplib.Client{Scheme: u.Scheme, Host: u.Host, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second}
	switch r.Transport {
	case "tcp":
		p := gortsplib.ProtocolTCP
		c.Protocol = &p
	case "udp":
		p := gortsplib.ProtocolUDP
		c.Protocol = &p
	}
	if err := c.Start(); err != nil {
		return err
	}
	defer c.Close()
	stop := context.AfterFunc(ctx, c.Close)
	defer stop()

	desc, _, err := c.Describe(u)
	if err != nil {
		return fmt.Errorf("describe: %w", err)
	}

	m := &tsMuxer{w: w}
	var h264f *format.H264
	var h265f *format.H265
	var aacf *format.MPEG4Audio
	h264m := desc.FindFormat(&h264f)
	h265m := desc.FindFormat(&h265f)
	var aacm *description.Media
	if r.Audio {
		aacm = desc.FindFormat(&aacf)
	}

	var video *description.Media
	switch {
	case h264m != nil:
		video = h264m
	case h265m != nil:
		video = h265m
	default:
		return errors.New("camera has no H.264 or H.265 stream; use source: ffmpeg for other codecs")
	}
	setups := []*description.Media{video}
	var g711f *format.G711
	var g711m *description.Media
	if aacm != nil && aacf.Config != nil {
		setups = append(setups, aacm)
	} else if r.Audio && r.FFmpegPath != "" || r.OnSound != nil {
		if g711m = desc.FindFormat(&g711f); g711m != nil {
			setups = append(setups, g711m)
		}
	}
	// Callbacks can only be registered for medias that are set up.
	for _, med := range setups {
		if _, err := c.Setup(desc.BaseURL, med, 0, 0); err != nil {
			return fmt.Errorf("setup: %w", err)
		}
	}
	if video == h264m {
		err = m.addH264(&c, h264m, h264f)
	} else {
		err = m.addH265(&c, h265m, h265f)
	}
	if err != nil {
		return err
	}
	switch {
	case g711m != nil:
		var heard []func(*rtp.Packet, int64)
		if r.OnSound != nil {
			level := &meter{muLaw: g711f.MULaw, window: max(1, g711f.SampleRate*g711f.ChannelCount/4), report: r.OnSound}
			heard = append(heard, func(pkt *rtp.Packet, _ int64) { level.add(pkt.Payload) })
		}
		if r.Audio && r.FFmpegPath != "" {
			// Without an encoder the video still plays.
			stopAudio, encode, err := m.addG711(ctx, g711f, r.FFmpegPath)
			if err != nil {
				if r.log != nil {
					r.log.Warn("sound is left out", "err", err)
				}
			} else {
				defer stopAudio()
				heard = append(heard, encode)
			}
		}
		rate := int64(g711f.ClockRate())
		c.OnPacketRTP(g711m, g711f, func(pkt *rtp.Packet) {
			pts, ok := c.PacketPTS(g711m, pkt)
			if !ok || len(pkt.Payload) == 0 {
				return
			}
			for _, f := range heard {
				f(pkt, pts/rate*90000+(pts%rate)*90000/rate)
			}
		})
	case len(setups) > 1:
		if err := m.addAAC(&c, aacm, aacf); err != nil {
			return err
		}
	}
	if err := m.init(); err != nil {
		return err
	}
	if _, err := c.Play(nil); err != nil {
		return fmt.Errorf("play: %w", err)
	}
	err = c.Wait()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if e := m.error(); e != nil {
		return e
	}
	return err
}

// tsMuxer turns decoded access units into MPEG-TS. Callbacks for
// different medias run concurrently, hence the mutex.
type tsMuxer struct {
	w      io.Writer
	mu     sync.Mutex
	tracks []*mpegts.Track
	tw     *mpegts.Writer
	err    error
}

func (m *tsMuxer) init() error {
	m.tw = &mpegts.Writer{W: m.w, Tracks: m.tracks}
	return m.tw.Initialize()
}

func (m *tsMuxer) fail(err error) {
	m.mu.Lock()
	if m.err == nil {
		m.err = err
	}
	m.mu.Unlock()
}

func (m *tsMuxer) error() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.err
}

func (m *tsMuxer) addH264(c *gortsplib.Client, med *description.Media, f *format.H264) error {
	track := &mpegts.Track{Codec: &tscodecs.H264{}}
	m.tracks = append(m.tracks, track)
	dec, err := f.CreateDecoder()
	if err != nil {
		return err
	}
	sps, pps := f.SPS, f.PPS
	var dts *h264.DTSExtractor
	c.OnPacketRTP(med, f, func(pkt *rtp.Packet) {
		pts, ok := c.PacketPTS(med, pkt)
		if !ok {
			return
		}
		au, err := dec.Decode(pkt)
		if err != nil {
			if !errors.Is(err, rtph264.ErrNonStartingPacketAndNoPrevious) && !errors.Is(err, rtph264.ErrMorePacketsNeeded) {
				m.fail(fmt.Errorf("h264 depacketizer: %w", err))
			}
			return
		}
		random := h264.IsRandomAccess(au)
		filtered := au[:0:0]
		for _, nalu := range au {
			switch h264.NALUType(nalu[0] & 0x1f) {
			case h264.NALUTypeSPS:
				sps = nalu
				continue
			case h264.NALUTypePPS:
				pps = nalu
				continue
			}
			filtered = append(filtered, nalu)
		}
		if len(filtered) == 0 {
			return
		}
		if random {
			if sps == nil || pps == nil {
				return
			}
			filtered = append([][]byte{sps, pps}, filtered...)
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if dts == nil {
			if !random {
				return
			}
			dts = &h264.DTSExtractor{}
			dts.Initialize()
		}
		d, err := dts.Extract(filtered, pts)
		if err != nil {
			dts = nil // resynchronise on the next keyframe
			return
		}
		if err := m.tw.WriteH264(track, pts, d, filtered); err != nil && m.err == nil {
			m.err = err
		}
	})
	return nil
}

func (m *tsMuxer) addH265(c *gortsplib.Client, med *description.Media, f *format.H265) error {
	track := &mpegts.Track{Codec: &tscodecs.H265{}}
	m.tracks = append(m.tracks, track)
	dec, err := f.CreateDecoder()
	if err != nil {
		return err
	}
	vps, sps, pps := f.VPS, f.SPS, f.PPS
	var dts *h265.DTSExtractor
	c.OnPacketRTP(med, f, func(pkt *rtp.Packet) {
		pts, ok := c.PacketPTS(med, pkt)
		if !ok {
			return
		}
		au, err := dec.Decode(pkt)
		if err != nil {
			if !errors.Is(err, rtph265.ErrNonStartingPacketAndNoPrevious) && !errors.Is(err, rtph265.ErrMorePacketsNeeded) {
				m.fail(fmt.Errorf("h265 depacketizer: %w", err))
			}
			return
		}
		random := h265.IsRandomAccess(au)
		filtered := au[:0:0]
		for _, nalu := range au {
			switch h265.NALUType((nalu[0] >> 1) & 0x3f) {
			case h265.NALUType_VPS_NUT:
				vps = nalu
				continue
			case h265.NALUType_SPS_NUT:
				sps = nalu
				continue
			case h265.NALUType_PPS_NUT:
				pps = nalu
				continue
			}
			filtered = append(filtered, nalu)
		}
		if len(filtered) == 0 {
			return
		}
		if random {
			if vps == nil || sps == nil || pps == nil {
				return
			}
			filtered = append([][]byte{vps, sps, pps}, filtered...)
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if dts == nil {
			if !random {
				return
			}
			dts = &h265.DTSExtractor{}
			dts.Initialize()
		}
		d, err := dts.Extract(filtered, pts)
		if err != nil {
			dts = nil
			return
		}
		if err := m.tw.WriteH265(track, pts, d, filtered); err != nil && m.err == nil {
			m.err = err
		}
	})
	return nil
}

func (m *tsMuxer) addAAC(c *gortsplib.Client, med *description.Media, f *format.MPEG4Audio) error {
	track := &mpegts.Track{Codec: &tscodecs.MPEG4Audio{Config: *f.Config}}
	m.tracks = append(m.tracks, track)
	dec, err := f.CreateDecoder()
	if err != nil {
		return err
	}
	rate := int64(f.ClockRate())
	c.OnPacketRTP(med, f, func(pkt *rtp.Packet) {
		pts, ok := c.PacketPTS(med, pkt)
		if !ok {
			return
		}
		aus, err := dec.Decode(pkt)
		if err != nil {
			return
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if err := m.tw.WriteMPEG4Audio(track, pts/rate*90000+(pts%rate)*90000/rate, aus); err != nil && m.err == nil {
			m.err = err
		}
	})
	return nil
}
