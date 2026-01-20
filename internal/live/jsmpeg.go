package live

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"time"

	"github.com/gorilla/websocket"

	"aerie/internal/buffer"
)

// JSMpeg transcodes to MPEG-1 for browsers that cannot play the camera's own
// codec. ffmpeg reads and writes pipes only.
func JSMpeg(ctx context.Context, ws *websocket.Conn, ring *buffer.Ring, ffmpeg string, width, height int) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	src, ok := NewReader(ctx, ring)
	if !ok {
		return errors.New("no video yet")
	}
	cmd := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-loglevel", "error", "-threads", "2",
		"-fflags", "nobuffer", "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", fmt.Sprintf("scale=%d:%d", width&^1, height&^1), "-r", "24",
		"-c:v", "mpeg1video", "-q:v", "8", "-bf", "0", "-f", "mpegts", "pipe:1")
	cmd.Stdin = src
	cmd.WaitDelay = time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() {
		defer cancel()
		for {
			if _, _, err := ws.ReadMessage(); err != nil {
				return
			}
		}
	}()
	buf := make([]byte, 32<<10)
	for {
		n, err := out.Read(buf)
		if n > 0 {
			ws.SetWriteDeadline(time.Now().Add(writeTimeout))
			if werr := ws.WriteMessage(websocket.BinaryMessage, buf[:n]); werr != nil {
				err = werr
			}
		}
		if err != nil {
			cancel()
			cmd.Wait()
			return err
		}
	}
}
