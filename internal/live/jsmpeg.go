package live

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"time"

	"github.com/gorilla/websocket"

	"aerie/internal/buffer"
	"aerie/internal/hwaccel"
)

// firstPicture is how long the graphics card may take to show something.
var firstPicture = 10 * time.Second

// JSMpeg transcodes to MPEG-1 for browsers that cannot play the camera's own
// codec. ffmpeg reads and writes pipes only. The graphics card decodes when
// there is one, and the CPU takes over if it fails; no card makes MPEG-1, so
// that is always up to the CPU.
func JSMpeg(ctx context.Context, ws *websocket.Conn, ring *buffer.Ring, ffmpeg string, gpu *hwaccel.GPU, width, height int) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	src, ok := NewReader(ctx, ring)
	if !ok {
		return ErrNotSending
	}
	go func() {
		defer cancel()
		for {
			if _, _, err := ws.ReadMessage(); err != nil {
				return
			}
		}
	}()
	send := func(p []byte) error {
		ws.SetWriteDeadline(time.Now().Add(writeTimeout))
		return ws.WriteMessage(websocket.BinaryMessage, p)
	}
	if dev := gpu.Decoder(ctx, ring.Camera()); dev != nil {
		sent, err := transcode(ctx, src, ffmpeg, dev, width, height, send)
		if sent || ctx.Err() != nil {
			return err
		}
		if src, ok = NewReader(ctx, ring); !ok {
			return ErrNotSending // the camera stopped, which is not the card's fault
		}
		gpu.Failed(ring.Camera(), err)
	}
	_, err := transcode(ctx, src, ffmpeg, nil, width, height, send)
	return err
}

// jsmpegArgs is ffmpeg's command line. A nil device is the CPU.
func jsmpegArgs(dev *hwaccel.Device, width, height int) []string {
	args := append([]string{"-hide_banner", "-loglevel", "error", "-threads", "2"}, dev.DecodeArgs()...)
	return append(args, "-fflags", "nobuffer", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", fmt.Sprintf("%sscale=%d:%d", dev.Download(), width&^1, height&^1), "-r", "24",
		"-c:v", "mpeg1video", "-q:v", "8", "-bf", "0", "-f", "mpegts", "pipe:1")
}

// transcode runs until the video, ffmpeg or send ends. sent tells whether
// there was any output.
func transcode(ctx context.Context, src *Reader, ffmpeg string, dev *hwaccel.Device, width, height int, send func([]byte) error) (sent bool, err error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg, jsmpegArgs(dev, width, height)...)
	var complaint hwaccel.Complaint
	cmd.Stdin, cmd.Stderr = src, &complaint
	cmd.WaitDelay = time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return false, err
	}
	if err := cmd.Start(); err != nil {
		return false, err
	}
	if dev != nil {
		stuck := time.AfterFunc(firstPicture, cancel)
		defer stuck.Stop()
		show := send
		send = func(p []byte) error { stuck.Stop(); return show(p) }
	}
	buf := make([]byte, 32<<10)
	for {
		n, err := out.Read(buf)
		if n > 0 {
			sent = true
			if werr := send(buf[:n]); werr != nil {
				err = werr
			}
		}
		if err != nil {
			if !sent && ctx.Err() != nil {
				err = errors.New("no picture in time")
			}
			cancel()
			cmd.Wait()
			return sent, complaint.Explain(err)
		}
	}
}
