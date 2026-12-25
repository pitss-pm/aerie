package source

import (
	"fmt"
	"net/url"
	"strings"

	"aerie/internal/config"
	"aerie/internal/hwaccel"
)

// Input presets for ffmpeg (assuming libavformat >= 59, i.e. ffmpeg 5 or
// newer).
func inputPresets() map[string][]string {
	ua := []string{"-user_agent", "FFmpeg Aerie/" + Version}
	return map[string][]string{
		"preset-http-mjpeg-generic": append(ua[:2:2],
			"-avoid_negative_ts", "make_zero", "-fflags", "nobuffer", "-flags", "low_delay",
			"-strict", "experimental", "-fflags", "+genpts+discardcorrupt", "-use_wallclock_as_timestamps", "1"),
		"preset-http-reolink": append(ua[:2:2],
			"-avoid_negative_ts", "make_zero", "-fflags", "+genpts+discardcorrupt", "-flags", "low_delay",
			"-strict", "experimental", "-analyzeduration", "1000M", "-probesize", "1000M", "-rw_timeout", "10000000"),
		"preset-rtmp-generic": {
			"-avoid_negative_ts", "make_zero", "-fflags", "nobuffer", "-flags", "low_delay",
			"-strict", "experimental", "-fflags", "+genpts+discardcorrupt", "-rw_timeout", "10000000",
			"-use_wallclock_as_timestamps", "1", "-f", "live_flv"},
		"preset-rtsp-generic": append(ua[:2:2],
			"-avoid_negative_ts", "make_zero", "-fflags", "+genpts+discardcorrupt", "-rtsp_transport", "tcp",
			"-timeout", "10000000", "-use_wallclock_as_timestamps", "1"),
		"preset-rtsp-restream": append(ua[:2:2], "-rtsp_transport", "tcp", "-timeout", "10000000"),
		"preset-rtsp-restream-low-latency": append(ua[:2:2], "-rtsp_transport", "tcp", "-timeout", "10000000",
			"-fflags", "nobuffer", "-flags", "low_delay"),
		"preset-rtsp-udp": append(ua[:2:2],
			"-avoid_negative_ts", "make_zero", "-fflags", "+genpts+discardcorrupt", "-rtsp_transport", "udp",
			"-timeout", "10000000", "-use_wallclock_as_timestamps", "1"),
		"preset-rtsp-blue-iris": append(ua[:2:2],
			"-avoid_negative_ts", "make_zero", "-flags", "low_delay", "-strict", "experimental",
			"-fflags", "+genpts+discardcorrupt", "-rtsp_transport", "tcp", "-timeout", "10000000",
			"-use_wallclock_as_timestamps", "1"),
	}
}

// Output presets keep the standard names but mux MPEG-TS to stdout instead of
// writing segment files to disk.
var outputPresets = map[string][]string{
	"preset-record-generic":            {"-map", "0:v:0", "-c:v", "copy", "-an"},
	"preset-record-generic-audio-aac":  {"-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy", "-c:a", "aac"},
	"preset-record-generic-audio-copy": {"-map", "0:v:0", "-map", "0:a:0?", "-c", "copy"},
}

// pipeOutput is always last: the stream goes to stdout, which is a pipe
// into Aerie.
var pipeOutput = []string{"-f", "mpegts", "-mpegts_flags", "+resend_headers", "-muxdelay", "0", "-muxpreload", "0", "pipe:1"}

func expand(args []string, presets map[string][]string) []string {
	if len(args) == 1 {
		if p, ok := presets[args[0]]; ok {
			return p
		}
	}
	return args
}

// transcodePreset makes H.264 of a camera's video, on the graphics card when
// there is one. The other presets copy it.
const transcodePreset = "preset-record-h264"

// Transcodes tells whether a camera's video is made anew by the preset.
func Transcodes(cam config.CameraConfig) bool {
	return cam.EffectiveSource() == "ffmpeg" && len(cam.FFmpeg.OutputArgs) == 1 && cam.FFmpeg.OutputArgs[0] == transcodePreset
}

// FFmpegArgs builds the ffmpeg command line (without the binary). The device
// only matters to cameras that Transcodes; nil is the CPU.
func FFmpegArgs(cam config.CameraConfig, dev *hwaccel.Device) ([]string, error) {
	args := []string{"-hide_banner", "-loglevel", "warning", "-nostdin", "-nostats"}
	args = append(args, cam.FFmpeg.GlobalArgs...)

	in := []string(cam.FFmpeg.InputArgs)
	if len(in) == 0 {
		if u, err := url.Parse(cam.URL); err == nil && strings.HasPrefix(u.Scheme, "rtsp") {
			in = []string{"preset-rtsp-generic"}
		}
	}
	in = expand(in, inputPresets())
	for _, a := range in {
		if strings.HasPrefix(a, "preset-") {
			return nil, fmt.Errorf("unknown ffmpeg input preset %q", a)
		}
	}
	before, after := dev.EncodeArgs()
	if Transcodes(cam) {
		args = append(args, before...)
	}
	args = append(args, in...)
	args = append(args, "-i", cam.URL)

	out := []string(cam.FFmpeg.OutputArgs)
	if len(out) == 0 {
		out = []string{"preset-record-generic"}
		if cam.Audio {
			out = []string{"preset-record-generic-audio-aac"}
		}
	}
	if Transcodes(cam) {
		out = append([]string{"-map", "0:v:0"}, after...)
		if cam.Audio {
			out = append(out, "-map", "0:a:0?", "-c:a", "aac")
		}
	}
	out = expand(out, outputPresets)
	for _, a := range out {
		if strings.HasPrefix(a, "preset-") {
			return nil, fmt.Errorf("unknown ffmpeg output preset %q", a)
		}
		if a == "-f" || strings.Contains(a, "%") || strings.HasSuffix(a, ".mp4") || strings.HasSuffix(a, ".ts") {
			return nil, fmt.Errorf("ffmpeg output_args must not set a format or an output file (got %q): Aerie reads the stream from a pipe", a)
		}
	}
	args = append(args, out...)
	return append(args, pipeOutput...), nil
}
