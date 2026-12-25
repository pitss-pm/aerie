package source

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"

	"aerie/internal/hwaccel"
	"aerie/internal/redact"
)

// FFmpeg runs ffmpeg and reads MPEG-TS from its stdout.
type FFmpeg struct {
	Path string
	Args []string
	log  *slog.Logger
	said hwaccel.Complaint
}

// Reason is the first thing that went wrong, in place of the last lines that
// Run's error has.
func (f *FFmpeg) Reason(err error) error { return f.said.Explain(err) }

func (f *FFmpeg) Kind() string { return "ffmpeg" }

// Run starts ffmpeg and copies its output to w until it exits.
func (f *FFmpeg) Run(ctx context.Context, w io.Writer) error {
	cmd := exec.CommandContext(ctx, f.Path, f.Args...)
	cmd.Env = ffmpegEnv()
	cmd.Dir = "/"
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 5 * time.Second
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start ffmpeg: %w", err)
	}

	tail := make(chan string, 1)
	go func() {
		// Keep ffmpeg's last words for the error, and log them as they come.
		var last []string
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			line := redact.String(sc.Text())
			f.said.Write([]byte(line + "\n"))
			if f.log != nil {
				f.log.Debug("ffmpeg", "line", line)
			}
			last = append(last, line)
			if len(last) > 5 {
				last = last[1:]
			}
		}
		tail <- strings.Join(last, " | ")
	}()

	buf := make([]byte, 64<<10)
	_, copyErr := io.CopyBuffer(w, stdout, buf)
	waitErr := cmd.Wait()
	msg := <-tail
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if copyErr != nil {
		return copyErr
	}
	if waitErr == nil {
		waitErr = errors.New("stream ended")
	}
	if msg != "" {
		return fmt.Errorf("ffmpeg: %v: %s", waitErr, msg)
	}
	return fmt.Errorf("ffmpeg: %w", waitErr)
}

// ffmpegEnv drops variables that would make ffmpeg write files.
func ffmpegEnv() []string {
	var env []string
	for _, kv := range os.Environ() {
		if strings.HasPrefix(kv, "FFREPORT=") {
			continue
		}
		env = append(env, kv)
	}
	return env
}
