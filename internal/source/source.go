// Package source reads a camera and produces an MPEG-TS byte stream.
//
// Sources write to an io.Writer only: ffmpeg's output is a pipe into this
// process and the native RTSP reader muxes in memory, so no source ever
// creates a file.
package source

import (
	"context"
	"fmt"
	"io"
	"log/slog"

	"aerie/internal/config"
	"aerie/internal/hwaccel"
)

// Version is reported in user agents.
var Version = "dev"

// Source produces a TS stream until the context ends or the camera fails.
type Source interface {
	Run(ctx context.Context, w io.Writer) error
	Kind() string
}

// New builds the source for a camera. dev is the graphics card to encode with,
// nil for the CPU.
func New(name string, cam config.CameraConfig, ffmpegPath string, dev *hwaccel.Device, log *slog.Logger) (Source, error) {
	switch cam.EffectiveSource() {
	case "rtsp":
		return &RTSP{URL: cam.URL, Transport: cam.RTSP.Transport, Audio: cam.Audio, FFmpegPath: ffmpegPath, log: log}, nil
	case "ffmpeg":
		args, err := FFmpegArgs(cam, dev)
		if err != nil {
			return nil, fmt.Errorf("camera %s: %w", name, err)
		}
		return &FFmpeg{Path: ffmpegPath, Args: args, log: log}, nil
	}
	return nil, fmt.Errorf("camera %s: unknown source %q", name, cam.Source)
}
