// Package hwaccel lets ffmpeg use a graphics card: NVIDIA through CUDA (NVDEC
// and NVENC), AMD and Intel through VAAPI.
//
// A card is only used after ffmpeg has decoded a short test video on it, and
// everything that uses it falls back to the CPU when it fails.
package hwaccel

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// The choices for node.gpu.
const (
	Off    = "off"
	Auto   = "auto"
	NVIDIA = "nvidia"
	AMD    = "amd"
	Intel  = "intel"
)

// Modes are the choices, in the order they are offered.
var Modes = []string{Off, Auto, NVIDIA, AMD, Intel}

// ValidMode tells whether mode is a choice; an empty one means off.
func ValidMode(mode string) bool { return mode == "" || slices.Contains(Modes, mode) }

// Device is a graphics card that ffmpeg can use. A nil Device is the CPU, so
// the methods can be used without asking which it is.
type Device struct {
	Vendor string // NVIDIA, AMD or Intel
	Node   string // the render node, for VAAPI
}

func (d *Device) String() string {
	names := map[string]string{NVIDIA: "NVIDIA", AMD: "AMD", Intel: "Intel"}
	switch {
	case d == nil:
		return "CPU"
	case d.Vendor == NVIDIA:
		return "NVIDIA (CUDA)"
	}
	return names[d.Vendor] + " (VAAPI, " + filepath.Base(d.Node) + ")"
}

// Same tells whether d and o are one card, or both the CPU.
func (d *Device) Same(o *Device) bool {
	return d == o || d != nil && o != nil && *d == *o
}

// api is ffmpeg's name for how the card is reached.
func (d *Device) api() string {
	if d.Vendor == NVIDIA {
		return "cuda"
	}
	return "vaapi"
}

// DecodeArgs go before ffmpeg's -i. Pictures stay on the card until Download,
// so one that the card cannot decode is an error and not silently decoded by
// the CPU.
func (d *Device) DecodeArgs() []string {
	if d == nil {
		return nil
	}
	args := []string{"-hwaccel", d.api()}
	if d.Node != "" {
		args = append(args, "-hwaccel_device", d.Node)
	}
	return append(args, "-hwaccel_output_format", d.api())
}

// Download is the filter, with a comma after it, that fetches pictures from
// the card. Filters that drop pictures belong before it, others after it: the
// CPU then scales as it always did, and motion detection sees the same picture
// whichever decoded it.
func (d *Device) Download() string {
	if d == nil {
		return ""
	}
	return "hwdownload,format=nv12,"
}

// EncodeArgs make H.264. before goes in front of ffmpeg's -i and lets the card
// decode what it can too; after follows the choice of streams. There are no
// B-frames, which would delay the live view, and a keyframe every 50 pictures,
// where recordings are cut.
func (d *Device) EncodeArgs() (before, after []string) {
	const gop = "50"
	switch {
	case d == nil:
		return nil, []string{"-c:v", "libx264", "-preset", "veryfast", "-bf", "0", "-g", gop, "-pix_fmt", "yuv420p"}
	case d.Vendor == NVIDIA:
		return []string{"-hwaccel", "cuda"},
			[]string{"-c:v", "h264_nvenc", "-preset", "p4", "-bf", "0", "-g", gop, "-pix_fmt", "yuv420p"}
	}
	return []string{"-vaapi_device", d.Node, "-hwaccel", "vaapi", "-hwaccel_device", d.Node},
		[]string{"-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi", "-bf", "0", "-g", gop}
}

// vendorIDs are the PCI vendors of render nodes.
var vendorIDs = map[string]string{"0x1002": AMD, "0x8086": Intel}

// candidates lists the cards worth trying for a mode. Whether they work is for
// the probe to say: a card's device files are no proof of a working driver.
func candidates(mode, dev, sys string) []*Device {
	var out []*Device
	if mode == Auto || mode == NVIDIA {
		out = append(out, &Device{Vendor: NVIDIA})
	}
	nodes, _ := filepath.Glob(filepath.Join(dev, "renderD*"))
	for _, vendor := range []string{AMD, Intel} {
		if mode != Auto && mode != vendor {
			continue
		}
		for _, node := range nodes {
			id, _ := os.ReadFile(filepath.Join(sys, filepath.Base(node), "device", "vendor"))
			if vendorIDs[strings.TrimSpace(string(id))] == vendor {
				out = append(out, &Device{Vendor: vendor, Node: node})
			}
		}
	}
	return out
}
