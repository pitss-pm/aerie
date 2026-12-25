package source

import (
	"slices"
	"testing"

	"aerie/internal/config"
	"aerie/internal/hwaccel"
)

var (
	nvidia = &hwaccel.Device{Vendor: hwaccel.NVIDIA}
	amd    = &hwaccel.Device{Vendor: hwaccel.AMD, Node: "/dev/dri/renderD130"}
)

// transcodeCam is a camera whose video the preset makes anew.
func transcodeCam(audio bool) config.CameraConfig {
	return config.CameraConfig{
		URL: "rtsp://cam/1", Source: "ffmpeg", Audio: audio,
		FFmpeg: config.FFmpegConfig{
			InputArgs:  config.StringOrList{"-f", "mpegts"},
			OutputArgs: config.StringOrList{"preset-record-h264"},
		},
	}
}

func TestTranscodes(t *testing.T) {
	for _, c := range []struct {
		name string
		cam  config.CameraConfig
		want bool
	}{
		{"h264 preset", transcodeCam(false), true},
		{"other preset", config.CameraConfig{Source: "ffmpeg", FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"preset-record-generic"}}}, false},
		{"two presets", config.CameraConfig{Source: "ffmpeg", FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"preset-record-h264", "preset-record-generic"}}}, false},
		{"custom args", config.CameraConfig{Source: "ffmpeg", FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"-c:v", "copy"}}}, false},
		{"no output args", config.CameraConfig{Source: "ffmpeg"}, false},
		{"rtsp source", config.CameraConfig{URL: "rtsp://cam/1", FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"preset-record-h264"}}}, false},
	} {
		if got := Transcodes(c.cam); got != c.want {
			t.Errorf("%s: Transcodes = %v, want %v", c.name, got, c.want)
		}
	}
}

// The H.264 preset puts the card's arguments before -i and its codec arguments
// after it, for the CPU and for each kind of card, with and without sound.
func TestFFmpegArgsForH264(t *testing.T) {
	base := []string{"-hide_banner", "-loglevel", "warning", "-nostdin", "-nostats"}
	in := []string{"-f", "mpegts"}
	url := []string{"-i", "rtsp://cam/1"}
	pipe := []string{"-f", "mpegts", "-mpegts_flags", "+resend_headers", "-muxdelay", "0", "-muxpreload", "0", "pipe:1"}
	cpuAfter := []string{"-c:v", "libx264", "-preset", "veryfast", "-bf", "0", "-g", "50", "-pix_fmt", "yuv420p"}
	nvencAfter := []string{"-c:v", "h264_nvenc", "-preset", "p4", "-bf", "0", "-g", "50", "-pix_fmt", "yuv420p"}
	vaapiAfter := []string{"-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi", "-bf", "0", "-g", "50"}
	node := amd.Node

	for _, c := range []struct {
		name   string
		dev    *hwaccel.Device
		audio  bool
		before []string
		after  []string
	}{
		{"CPU", nil, false, nil, cpuAfter},
		{"CPU with sound", nil, true, nil, cpuAfter},
		{"NVIDIA", nvidia, false, []string{"-hwaccel", "cuda"}, nvencAfter},
		{"NVIDIA with sound", nvidia, true, []string{"-hwaccel", "cuda"}, nvencAfter},
		{"AMD", amd, false, []string{"-vaapi_device", node, "-hwaccel", "vaapi", "-hwaccel_device", node}, vaapiAfter},
		{"AMD with sound", amd, true, []string{"-vaapi_device", node, "-hwaccel", "vaapi", "-hwaccel_device", node}, vaapiAfter},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, err := FFmpegArgs(transcodeCam(c.audio), c.dev)
			if err != nil {
				t.Fatal(err)
			}
			audio := []string{}
			if c.audio {
				audio = []string{"-map", "0:a:0?", "-c:a", "aac"}
			}
			want := slices.Concat(base, c.before, in, url, []string{"-map", "0:v:0"}, c.after, audio, pipe)
			if !slices.Equal(got, want) {
				t.Fatalf("args = %q, want %q", got, want)
			}
			at := slices.Index(got, "-i")
			if len(c.before) > 0 && slices.Index(got, c.before[0]) > at {
				t.Fatalf("card arguments are after -i: %q", got)
			}
			codec := slices.IndexFunc(got, func(a string) bool { return a == "h264_nvenc" || a == "h264_vaapi" || a == "libx264" })
			if codec < at {
				t.Fatalf("codec arguments are before -i: %q", got)
			}
		})
	}
}

// Every other preset, and custom output arguments, are byte for byte the same
// whether a card is there or not.
func TestOtherPresetsIgnoreTheCard(t *testing.T) {
	cams := map[string]config.CameraConfig{
		"generic":       {URL: "rtsp://cam/1", Source: "ffmpeg", FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"preset-record-generic"}}},
		"generic audio": {URL: "rtsp://cam/1", Source: "ffmpeg", Audio: true, FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"preset-record-generic-audio-aac"}}},
		"audio copy":    {URL: "rtsp://cam/1", Source: "ffmpeg", FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"preset-record-generic-audio-copy"}}},
		"custom":        {URL: "rtsp://cam/1", Source: "ffmpeg", FFmpeg: config.FFmpegConfig{OutputArgs: config.StringOrList{"-map", "0:v:0", "-c:v", "copy"}}},
		"default":       {URL: "rtsp://cam/1", Source: "ffmpeg"},
	}
	for name, cam := range cams {
		t.Run(name, func(t *testing.T) {
			want, err := FFmpegArgs(cam, nil)
			if err != nil {
				t.Fatal(err)
			}
			for _, dev := range []*hwaccel.Device{nvidia, amd} {
				got, err := FFmpegArgs(cam, dev)
				if err != nil {
					t.Fatal(err)
				}
				if !slices.Equal(got, want) {
					t.Fatalf("%v changed the command line:\n%q\n%q", dev, got, want)
				}
			}
		})
	}
}
