// Package live serves cameras to browsers straight from the memory buffer.
package live

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/bits"
	"strings"
	"time"

	"github.com/bluenviron/mediacommon/v2/pkg/codecs/h264"
	"github.com/bluenviron/mediacommon/v2/pkg/codecs/h265"
	"github.com/bluenviron/mediacommon/v2/pkg/codecs/mpeg4audio"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/fmp4"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/fmp4/seekablebuffer"
	"github.com/bluenviron/mediacommon/v2/pkg/formats/mpegts"
	"github.com/gorilla/websocket"

	"aerie/internal/buffer"
)

const (
	clock        = 90000
	idleTimeout  = 30 * time.Second
	writeTimeout = 10 * time.Second
	// StaleAfter is how long after a camera's last bytes live view still
	// starts from its buffer.
	StaleAfter = 5 * time.Second
)

// ErrNotSending is told to the browser, which keeps trying.
var ErrNotSending = errors.New("the camera is not sending video")

// Reader follows a camera's buffer as a byte stream, starting at the newest
// segment that begins with a keyframe.
type Reader struct {
	ctx    context.Context
	ring   *buffer.Ring
	cur    buffer.Cursor
	data   [][]byte
	onLive func() error // called once, when the backlog has been read
}

// NewReader returns false when the camera has no video yet, or has stopped
// sending: replaying what is left in memory would look like a live picture.
func NewReader(ctx context.Context, ring *buffer.Ring) (*Reader, bool) {
	cur, ok := ring.LiveStart()
	return &Reader{ctx: ctx, ring: ring, cur: cur}, ok && ring.Fresh(time.Now(), StaleAfter)
}

// NewReaderAt starts at a given place.
func NewReaderAt(ctx context.Context, ring *buffer.Ring, cur buffer.Cursor) *Reader {
	return &Reader{ctx: ctx, ring: ring, cur: cur}
}

func (r *Reader) Read(p []byte) (int, error) {
	for len(r.data) == 0 {
		data, next, wait := r.ring.Read(r.cur)
		r.data, r.cur = data, next
		if wait == nil {
			continue
		}
		if f := r.onLive; f != nil {
			r.onLive = nil
			if err := f(); err != nil {
				return 0, err
			}
		}
		idle := time.NewTimer(idleTimeout)
		select {
		case <-wait:
			idle.Stop()
		case <-r.ctx.Done():
			idle.Stop()
			return 0, r.ctx.Err()
		case <-idle.C:
			return 0, ErrNotSending
		}
	}
	n := copy(p, r.data[0])
	if r.data[0] = r.data[0][n:]; len(r.data[0]) == 0 {
		r.data = r.data[1:]
	}
	return n, nil
}

type message struct {
	Type  string `json:"type"`
	Value string `json:"value"`
}

// MSE speaks go2rtc's websocket protocol for Media Source Extensions: the
// browser lists its codecs, and gets the stream's type and then fMP4.
func MSE(ctx context.Context, ws *websocket.Conn, ring *buffer.Ring) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ws.SetReadLimit(64 << 10)
	ws.SetReadDeadline(time.Now().Add(idleTimeout))
	var hello message
	for hello.Type != "mse" {
		_, b, err := ws.ReadMessage()
		if err != nil {
			return err
		}
		if err := json.Unmarshal(b, &hello); err != nil {
			return err
		}
	}
	ws.SetReadDeadline(time.Time{})
	go func() { // notices the browser going away
		defer cancel()
		for {
			if _, _, err := ws.ReadMessage(); err != nil {
				return
			}
		}
	}()
	err := Mux(ctx, ring, func(codec string) error {
		// H.264 profiles vary; browsers that take any take them all.
		if family, _, _ := strings.Cut(codec, "."); !strings.Contains(hello.Value, family) {
			return fmt.Errorf("mse: the browser cannot play %s", codec)
		}
		ws.SetWriteDeadline(time.Now().Add(writeTimeout))
		return ws.WriteJSON(message{"mse", `video/mp4; codecs="` + codec + `"`})
	}, func(b []byte) error {
		ws.SetWriteDeadline(time.Now().Add(writeTimeout))
		return ws.WriteMessage(websocket.BinaryMessage, b)
	})
	if err != nil && ctx.Err() == nil {
		ws.SetWriteDeadline(time.Now().Add(writeTimeout))
		ws.WriteJSON(message{"error", err.Error()})
	}
	return err
}

// Mux remuxes a camera's video to fragmented MP4, one fragment per frame,
// beginning at the newest keyframe, with its AAC sound. start gets the codec
// string before the first bytes are sent.
func Mux(ctx context.Context, ring *buffer.Ring, start func(codec string) error, send func([]byte) error) error {
	src, ok := NewReader(ctx, ring)
	if !ok {
		return ErrNotSending
	}
	ts := &mpegts.Reader{R: src}
	if err := ts.Initialize(); err != nil {
		return err
	}
	m := &muxer{start: start, send: send}
	for _, t := range ts.Tracks() {
		if c, ok := t.Codec.(*mpegts.CodecMPEG4Audio); ok {
			m.audio = &c.Config
			ts.OnDataMPEG4Audio(t, func(pts int64, aus [][]byte) error {
				m.sound(pts, aus)
				return nil
			})
		}
	}
	for _, t := range ts.Tracks() {
		switch t.Codec.(type) {
		case *mpegts.CodecH264:
			ts.OnDataH264(t, func(pts, dts int64, au [][]byte) error { return m.frame(pts, dts, au, false) })
		case *mpegts.CodecH265:
			ts.OnDataH265(t, func(pts, dts int64, au [][]byte) error { return m.frame(pts, dts, au, true) })
		default:
			continue
		}
		src.onLive = m.goLive
		for {
			if err := ts.Read(); err != nil {
				if errors.Is(err, io.EOF) {
					return nil
				}
				return err
			}
		}
	}
	return errors.New("the camera sends neither H.264 nor H.265")
}

type frame struct {
	dts    int64
	sample *fmp4.Sample
}

type muxer struct {
	start func(string) error
	send  func([]byte) error

	vps, sps, pps []byte
	h265          bool
	live          bool
	started       bool
	queue         []frame // the last frame waits for the next one's timestamp
	base          uint64
	seq           uint32

	audio  *mpeg4audio.AudioSpecificConfig // nil without sound
	sounds []sound                         // waiting for the next fragment
	heard  uint64                          // where the sound sent so far ends, in samples
}

// sound is one AAC frame and its time on the video's clock.
type sound struct {
	pts int64
	au  []byte
}

// aacSamples are in every AAC frame.
const aacSamples = 1024

func (m *muxer) sound(pts int64, aus [][]byte) {
	for i, au := range aus {
		m.sounds = append(m.sounds, sound{pts + int64(i)*aacSamples*clock/int64(m.audio.SampleRate), append([]byte(nil), au...)})
	}
	if len(m.sounds) > 500 { // no video to go with it
		m.sounds = m.sounds[len(m.sounds)-500:]
	}
}

// audioTrack takes the waiting sound up to the video time end, placed against
// the video frame at dts, which plays at base.
func (m *muxer) audioTrack(dts int64, base uint64, end int64) *fmp4.PartTrack {
	rate := int64(m.audio.SampleRate)
	t := &fmp4.PartTrack{ID: 2}
	n := 0
	for ; n < len(m.sounds) && m.sounds[n].pts < end; n++ {
		s := m.sounds[n]
		at := int64(base) + s.pts - dts
		if at < 0 {
			continue // from before the picture starts
		}
		if len(t.Samples) == 0 {
			t.BaseTime = uint64(at * rate / clock)
			// Follow on from the last fragment unless time really moved.
			if m.heard != 0 && t.BaseTime+uint64(rate/4) > m.heard && t.BaseTime < m.heard+uint64(rate/4) {
				t.BaseTime = m.heard
			}
		}
		t.Samples = append(t.Samples, &fmp4.Sample{Duration: aacSamples, Payload: s.au})
	}
	m.sounds = m.sounds[n:]
	if len(t.Samples) == 0 {
		return nil
	}
	m.heard = t.BaseTime + uint64(len(t.Samples))*aacSamples
	return t
}

// sample converts an access unit, remembering its parameter sets. It returns
// nil until the stream can be decoded.
func (m *muxer) sample(pts, dts int64, au [][]byte, hevc bool) (*fmp4.Sample, error) {
	m.h265 = hevc
	key := false
	var nalus [][]byte
	for _, n := range au {
		if len(n) == 0 {
			continue
		}
		if hevc {
			switch t := h265.NALUType(n[0] >> 1 & 0x3f); t {
			case h265.NALUType_VPS_NUT:
				m.vps = n
				continue
			case h265.NALUType_SPS_NUT:
				m.sps = n
				continue
			case h265.NALUType_PPS_NUT:
				m.pps = n
				continue
			case h265.NALUType_AUD_NUT:
				continue
			default:
				key = key || t >= 16 && t <= 21
			}
		} else {
			switch h264.NALUType(n[0] & 0x1f) {
			case h264.NALUTypeSPS:
				m.sps = n
				continue
			case h264.NALUTypePPS:
				m.pps = n
				continue
			case h264.NALUTypeAccessUnitDelimiter:
				continue
			case h264.NALUTypeIDR:
				key = true
			}
		}
		nalus = append(nalus, n)
	}
	if len(nalus) == 0 || m.sps == nil || m.pps == nil || hevc && m.vps == nil {
		return nil, nil
	}
	s := &fmp4.Sample{}
	fill := s.FillH264
	if hevc {
		fill = s.FillH265
	}
	if err := fill(int32(pts-dts), nalus); err != nil {
		return nil, err
	}
	s.IsNonSyncSample = !key
	return s, nil
}

func (m *muxer) frame(pts, dts int64, au [][]byte, hevc bool) error {
	s, err := m.sample(pts, dts, au, hevc)
	if err != nil || s == nil {
		return err
	}
	if !m.live && !s.IsNonSyncSample {
		m.queue = m.queue[:0] // a newer place to start from
	}
	if s.IsNonSyncSample && len(m.queue) == 0 && !m.started {
		return nil
	}
	m.queue = append(m.queue, frame{dts, s})
	if m.live {
		return m.flush()
	}
	return nil
}

func (m *muxer) goLive() error {
	m.live = true
	return m.flush()
}

func (m *muxer) flush() error {
	if len(m.queue) < 2 {
		return nil
	}
	if !m.started {
		m.started = true
		codec, init, err := m.init()
		if err != nil {
			return err
		}
		if err := m.start(codec); err != nil {
			return err
		}
		if err := m.send(init); err != nil {
			return err
		}
	}
	track := &fmp4.PartTrack{ID: 1, BaseTime: m.base}
	first, base := m.queue[0].dts, m.base
	end := m.queue[len(m.queue)-1].dts
	for i, f := range m.queue[:len(m.queue)-1] {
		d := m.queue[i+1].dts - f.dts
		if d <= 0 || d > 10*clock { // the camera restarted its clock
			d = clock / 25
		}
		f.sample.Duration = uint32(d)
		m.base += uint64(d)
		track.Samples = append(track.Samples, f.sample)
	}
	m.queue = append(m.queue[:0], m.queue[len(m.queue)-1])
	var buf seekablebuffer.Buffer
	part := fmp4.Part{SequenceNumber: m.seq, Tracks: []*fmp4.PartTrack{track}}
	if m.audio != nil {
		if a := m.audioTrack(first, base, end); a != nil {
			part.Tracks = append(part.Tracks, a)
		}
	}
	m.seq++
	if err := part.Marshal(&buf); err != nil {
		return err
	}
	return m.send(buf.Bytes())
}

func (m *muxer) init() (codec string, b []byte, err error) {
	t := &fmp4.InitTrack{ID: 1, TimeScale: clock}
	if m.h265 {
		t.Codec = &fmp4.CodecH265{VPS: m.vps, SPS: m.sps, PPS: m.pps}
		codec = hevcCodec(m.sps)
	} else {
		if len(m.sps) < 4 {
			return "", nil, errors.New("short H.264 SPS")
		}
		t.Codec = &fmp4.CodecH264{SPS: m.sps, PPS: m.pps}
		codec = fmt.Sprintf("avc1.%02X%02X%02X", m.sps[1], m.sps[2], m.sps[3])
	}
	var buf seekablebuffer.Buffer
	tracks := []*fmp4.InitTrack{t}
	if m.audio != nil {
		tracks = append(tracks, &fmp4.InitTrack{ID: 2, TimeScale: uint32(m.audio.SampleRate), Codec: &fmp4.CodecMPEG4Audio{Config: *m.audio}})
		codec += fmt.Sprintf(", mp4a.40.%d", m.audio.Type)
	}
	if err := (fmp4.Init{Tracks: tracks}).Marshal(&buf); err != nil {
		return "", nil, err
	}
	b = buf.Bytes()
	if m.h265 {
		// Safari only plays the hvc1 flavour. The parameter sets are in
		// hvcC, as it demands, so the name is the only difference.
		b = []byte(strings.Replace(string(b), "hev1", "hvc1", 1))
	}
	return codec, b, nil
}

// hevcCodec renders the RFC 6381 name of an H.265 stream from its SPS.
func hevcCodec(sps []byte) string {
	b := h264.EmulationPreventionRemove(sps)
	if len(b) < 15 {
		return "hvc1.1.6.L153.B0"
	}
	b = b[3:] // NAL header, then VPS id and sub-layer count
	space := []string{"", "A", "B", "C"}[b[0]>>6]
	tier := "L"
	if b[0]&0x20 != 0 {
		tier = "H"
	}
	compat := bits.Reverse32(uint32(b[1])<<24 | uint32(b[2])<<16 | uint32(b[3])<<8 | uint32(b[4]))
	s := fmt.Sprintf("hvc1.%s%d.%X.%s%d", space, b[0]&0x1f, compat, tier, b[11])
	constraints := b[5:11]
	for len(constraints) > 0 && constraints[len(constraints)-1] == 0 {
		constraints = constraints[:len(constraints)-1]
	}
	for _, c := range constraints {
		s += fmt.Sprintf(".%X", c)
	}
	return s
}
