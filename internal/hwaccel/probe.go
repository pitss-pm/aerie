package hwaccel

import (
	"bytes"
	"cmp"
	"context"
	_ "embed"
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"aerie/internal/redact"
)

// sample is a second of ffmpeg's test pattern as H.264 in MPEG-TS, 640x360.
//
//go:embed sample.ts
var sample []byte

// probeTimeout bounds one try: a driver can hang.
const probeTimeout = 15 * time.Second

// builtWith tells whether this ffmpeg has the card's API compiled in, as the
// error it gives otherwise does not say so.
func builtWith(ctx context.Context, ffmpeg, api string) (bool, error) {
	out, err := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-hwaccels").Output()
	if err != nil {
		return false, fmt.Errorf("ffmpeg does not run: %w", err)
	}
	return slices.Contains(strings.Fields(string(out)), api), nil
}

// probeDecode decodes the sample on the card, as motion detection does.
func probeDecode(ctx context.Context, ffmpeg string, d *Device) error {
	if ok, err := builtWith(ctx, ffmpeg, d.api()); err != nil {
		return err
	} else if !ok {
		return fmt.Errorf("this ffmpeg was built without %s; use Aerie's GPU image or another ffmpeg", strings.ToUpper(d.api()))
	}
	const w, h = 320, 180
	args := append([]string{"-hide_banner", "-loglevel", "error"}, d.DecodeArgs()...)
	out, err := try(ctx, ffmpeg, append(args, "-f", "mpegts", "-i", "pipe:0", "-an",
		"-vf", fmt.Sprintf("fps=5,%sscale=%d:%d", d.Download(), w, h), "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"))
	if err == nil && len(out) < w*h*3/2 {
		err = errors.New("no picture came back from the graphics card")
	}
	return err
}

// probeEncode makes H.264 of the sample on the card.
func probeEncode(ctx context.Context, ffmpeg string, d *Device) error {
	before, after := d.EncodeArgs()
	args := append([]string{"-hide_banner", "-loglevel", "error"}, before...)
	args = append(append(args, "-f", "mpegts", "-i", "pipe:0", "-an"), after...)
	out, err := try(ctx, ffmpeg, append(args, "-f", "mpegts", "pipe:1"))
	if err == nil && len(out) == 0 {
		err = errors.New("no video came back from the graphics card")
	}
	return err
}

func try(ctx context.Context, ffmpeg string, args []string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg, args...)
	var out bytes.Buffer
	var complaint Complaint
	cmd.Stdin, cmd.Stdout, cmd.Stderr, cmd.WaitDelay = bytes.NewReader(sample), &out, &complaint, time.Second
	err := cmd.Run()
	if ctx.Err() != nil {
		return nil, errors.New("the graphics card did not answer in time")
	}
	return out.Bytes(), complaint.Explain(err)
}

// Complaint keeps the first and the last things ffmpeg says. When a card cannot
// be opened the first name the cause, and when it fails at work the last do.
type Complaint struct {
	mu          sync.Mutex
	first, last []byte
}

// complaintPart is how much is kept of each end.
const complaintPart = 1024

func (c *Complaint) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	n := len(p)
	head := min(complaintPart-len(c.first), n)
	c.first = append(c.first, p[:head]...)
	if c.last = append(c.last, p[head:]...); len(c.last) > complaintPart {
		c.last = bytes.Clone(c.last[len(c.last)-complaintPart:])
	}
	return n, nil
}

var (
	// speaker is what ffmpeg puts before a message: [h264 @ 0x55d0].
	speaker = regexp.MustCompile(`^(\[[^\]]*\]\s*)+`)
	// telling is a line that says what went wrong, not a mere warning.
	telling = regexp.MustCompile(`(?i)\b(cannot|could not|no|not|failed|error|impossible|invalid|unknown|unsupported)\b`)
	hints   = []struct{ says, hint string }{
		{"libcuda", "the NVIDIA driver is not visible here; give the container the GPU"},
		{"libnvcuvid", "the NVIDIA video library is not visible here; add video to NVIDIA_DRIVER_CAPABILITIES"},
		{"libnvidia-encode", "the NVIDIA video library is not visible here; add video to NVIDIA_DRIVER_CAPABILITIES"},
		{"No VA display", "the render node cannot be opened; add its group to the container"},
		{"vaInitialize failed", "the card's VAAPI driver is missing or does not know this card"},
		{"OpenEncodeSessionEx failed", "the driver allows no more encoding sessions, or is too old"},
		{"CUDA_ERROR_OUT_OF_MEMORY", "the graphics card is out of memory"},
		{"Invalid output format nv12", "the card gives pictures that are not 8-bit, which is not supported"},
		{"hardware accelerator failed to decode", "the card could not decode a picture; the camera's video may be damaged"},
	}
)

// Explain replaces err by the first thing that ffmpeg said went wrong, and what
// it means when that is known. It returns nil when err is nil.
func (c *Complaint) Explain(err error) error {
	if err == nil {
		return nil
	}
	c.mu.Lock()
	said := strings.ToValidUTF8(string(c.first)+string(c.last), "")
	c.mu.Unlock()
	first := ""
	var lines []string
	for line := range strings.Lines(said) {
		lines = append(lines, redact.String(strings.TrimSpace(speaker.ReplaceAllString(line, ""))))
	}
	for _, h := range hints {
		for _, line := range lines {
			if strings.Contains(line, h.says) {
				return fmt.Errorf("%s (%s)", h.hint, line)
			}
		}
	}
	for _, line := range lines {
		if telling.MatchString(line) {
			first = line
			break
		}
		first = cmp.Or(first, line)
	}
	if first == "" {
		return err
	}
	return errors.New(first)
}
