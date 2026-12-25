package hwaccel

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

// writeScript writes an executable shell script.
func writeScript(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatal(err)
	}
}

// fakeFFmpeg writes a fake ffmpeg that lists hwaccels for -hwaccels and runs
// body for everything else. The body sees the arguments as "$@".
func fakeFFmpeg(t *testing.T, hwaccels, body string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the fake ffmpeg is a shell script")
	}
	path := filepath.Join(t.TempDir(), "ffmpeg")
	writeScript(t, path, `for a in "$@"; do
	if [ "$a" = "-hwaccels" ]; then
		printf '%s\n' `+hwaccels+`
		exit 0
	fi
done
`+body)
	return path
}

// decodeOrEncode answers a raw picture for decoding and some video for
// encoding, so a fake can stand in for both probes.
const decodeOrEncode = `cat > /dev/null
case " $* " in
*" rawvideo "*)
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	;;
*)
	printf 'encoded video'
	;;
esac
exit 0
`

// working is a fake ffmpeg that decodes and encodes on cuda.
func working(t *testing.T) string {
	return fakeFFmpeg(t, "cuda vaapi", decodeOrEncode)
}

// workingGPU returns a GPU whose card has been tried and works.
func workingGPU(t *testing.T) *GPU {
	t.Helper()
	g := New(working(t), slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	if g.Status().Device != "NVIDIA (CUDA)" {
		t.Fatalf("the fake card did not work: %+v", g.Status())
	}
	return g
}

func TestValidMode(t *testing.T) {
	for _, c := range []struct {
		mode string
		ok   bool
	}{
		{"", true}, {Off, true}, {Auto, true}, {NVIDIA, true}, {AMD, true}, {Intel, true},
		{"quantum", false}, {"CUDA", false}, {" off", false},
	} {
		if got := ValidMode(c.mode); got != c.ok {
			t.Errorf("ValidMode(%q) = %v, want %v", c.mode, got, c.ok)
		}
	}
}

func TestDeviceArgs(t *testing.T) {
	amd := &Device{Vendor: AMD, Node: "/dev/dri/renderD130"}
	intel := &Device{Vendor: Intel, Node: "/dev/dri/renderD128"}
	hwdownload := "hwdownload,format=nv12,"
	for _, c := range []struct {
		name    string
		dev     *Device
		decode  []string
		before  []string
		after   []string
		display string
	}{
		{
			name: "CPU", dev: nil, decode: nil,
			before:  nil,
			after:   []string{"-c:v", "libx264", "-preset", "veryfast", "-bf", "0", "-g", "50", "-pix_fmt", "yuv420p"},
			display: "CPU",
		},
		{
			name: "NVIDIA", dev: &Device{Vendor: NVIDIA},
			decode:  []string{"-hwaccel", "cuda", "-hwaccel_output_format", "cuda"},
			before:  []string{"-hwaccel", "cuda"},
			after:   []string{"-c:v", "h264_nvenc", "-preset", "p4", "-bf", "0", "-g", "50", "-pix_fmt", "yuv420p"},
			display: "NVIDIA (CUDA)",
		},
		{
			name: "AMD", dev: amd,
			decode:  []string{"-hwaccel", "vaapi", "-hwaccel_device", amd.Node, "-hwaccel_output_format", "vaapi"},
			before:  []string{"-vaapi_device", amd.Node, "-hwaccel", "vaapi", "-hwaccel_device", amd.Node},
			after:   []string{"-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi", "-bf", "0", "-g", "50"},
			display: "AMD (VAAPI, renderD130)",
		},
		{
			name: "Intel", dev: intel,
			decode:  []string{"-hwaccel", "vaapi", "-hwaccel_device", intel.Node, "-hwaccel_output_format", "vaapi"},
			before:  []string{"-vaapi_device", intel.Node, "-hwaccel", "vaapi", "-hwaccel_device", intel.Node},
			after:   []string{"-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi", "-bf", "0", "-g", "50"},
			display: "Intel (VAAPI, renderD128)",
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := c.dev.DecodeArgs(); !slices.Equal(got, c.decode) {
				t.Errorf("DecodeArgs = %q, want %q", got, c.decode)
			}
			wantDownload := ""
			if c.dev != nil {
				wantDownload = hwdownload
			}
			if got := c.dev.Download(); got != wantDownload {
				t.Errorf("Download = %q, want %q", got, wantDownload)
			}
			before, after := c.dev.EncodeArgs()
			if !slices.Equal(before, c.before) || !slices.Equal(after, c.after) {
				t.Errorf("EncodeArgs = %q, %q, want %q, %q", before, after, c.before, c.after)
			}
			if got := c.dev.String(); got != c.display {
				t.Errorf("String = %q, want %q", got, c.display)
			}
		})
	}
}

// fakeDrm makes a render node for Intel, NVIDIA and AMD, as a machine with all
// three would list them.
func fakeDrm(t *testing.T) (dev, sys string) {
	t.Helper()
	dev, sys = filepath.Join(t.TempDir(), "dri"), filepath.Join(t.TempDir(), "drm")
	if err := os.MkdirAll(dev, 0o755); err != nil {
		t.Fatal(err)
	}
	for node, vendor := range map[string]string{"renderD128": "0x8086", "renderD129": "0x10de", "renderD130": "0x1002"} {
		if err := os.WriteFile(filepath.Join(dev, node), nil, 0o644); err != nil {
			t.Fatal(err)
		}
		dir := filepath.Join(sys, node, "device")
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "vendor"), []byte(vendor+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dev, sys
}

func TestCandidates(t *testing.T) {
	dev, sys := fakeDrm(t)
	names := func(list []*Device) []string {
		var out []string
		for _, d := range list {
			out = append(out, d.String())
		}
		return out
	}
	nvidia := "NVIDIA (CUDA)"
	amd := "AMD (VAAPI, renderD130)"
	intel := "Intel (VAAPI, renderD128)"

	for _, c := range []struct {
		mode string
		want []string
	}{
		{Auto, []string{nvidia, amd, intel}},
		{NVIDIA, []string{nvidia}},
		{AMD, []string{amd}},
		{Intel, []string{intel}},
		{Off, nil},
	} {
		if got := names(candidates(c.mode, dev, sys)); !slices.Equal(got, c.want) {
			t.Errorf("candidates(%q) = %q, want %q", c.mode, got, c.want)
		}
	}

	// The NVIDIA render node is reached through CUDA, never through VAAPI.
	for _, mode := range []string{Auto, AMD, Intel} {
		for _, d := range candidates(mode, dev, sys) {
			if d.Node == filepath.Join(dev, "renderD129") {
				t.Errorf("candidates(%q) offered the NVIDIA render node for VAAPI: %v", mode, d)
			}
		}
	}
}

func TestSetFindsTheCard(t *testing.T) {
	ctx := context.Background()
	g := New(working(t), slog.New(slog.DiscardHandler))
	g.Set(ctx, NVIDIA)
	s := g.Status()
	if !s.Active || s.Device != "NVIDIA (CUDA)" || !s.Encodes || s.Reason != "" || s.EncodeReason != "" || s.Checking {
		t.Fatalf("status = %+v", s)
	}
	if g.Decoder(ctx, "yard") == nil || g.Encoder(ctx, "yard") == nil {
		t.Fatal("the card was not offered to a camera")
	}
}

func TestSetWithoutCuda(t *testing.T) {
	g := New(fakeFFmpeg(t, "vaapi", decodeOrEncode), slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	s := g.Status()
	if s.Active || !strings.Contains(s.Reason, "built without CUDA") {
		t.Fatalf("status = %+v", s)
	}
}

func TestSetReportsWhatFfmpegSaid(t *testing.T) {
	const driver = `[AVHWDeviceContext @ 0x55d0] Cannot load libcuda.so.1
[AVHWDeviceContext @ 0x55d0] Could not dynamically load CUDA
Device creation failed: -1.`
	g := New(fakeFFmpeg(t, "cuda", "cat > /dev/null\necho '"+strings.ReplaceAll(driver, "\n", "' >&2\necho '")+"' >&2\nexit 1\n"), slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	s := g.Status()
	if s.Active {
		t.Fatalf("a failing card was used: %+v", s)
	}
	if !strings.Contains(s.Reason, "NVIDIA driver is not visible") || !strings.Contains(s.Reason, "Cannot load libcuda.so.1") {
		t.Fatalf("reason = %q, want the driver hint and ffmpeg's first line", s.Reason)
	}
	if strings.Contains(s.Reason, "[AVHWDeviceContext") {
		t.Fatalf("reason keeps ffmpeg's prefix: %q", s.Reason)
	}
}

func TestSetWithoutAPicture(t *testing.T) {
	// Exit 0 but no picture: a driver that says it worked and produced nothing.
	g := New(fakeFFmpeg(t, "cuda", "cat > /dev/null\nexit 0\n"), slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	s := g.Status()
	if s.Active || !strings.Contains(s.Reason, "no picture came back") {
		t.Fatalf("status = %+v", s)
	}
}

func TestSetDecodesButCannotEncode(t *testing.T) {
	g := New(fakeFFmpeg(t, "cuda", `cat > /dev/null
case " $* " in
*" rawvideo "*)
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	exit 0
	;;
esac
echo 'nvenc is broken' >&2
exit 1
`), slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	s := g.Status()
	if !s.Active || s.Device != "NVIDIA (CUDA)" || s.Encodes || !strings.Contains(s.EncodeReason, "nvenc is broken") {
		t.Fatalf("status = %+v", s)
	}
	if g.Decoder(context.Background(), "yard") == nil || g.Encoder(context.Background(), "yard") != nil {
		t.Fatal("a card that cannot encode was offered for encoding")
	}
}

func TestSetWithoutFfmpeg(t *testing.T) {
	g := New(filepath.Join(t.TempDir(), "missing-ffmpeg"), slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	if s := g.Status(); s.Active || !strings.Contains(s.Reason, "ffmpeg does not run") {
		t.Fatalf("status = %+v", s)
	}
}

func TestAutoTriesTheNextCard(t *testing.T) {
	dev, sys := fakeDrm(t)
	// cuda is listed but fails; vaapi works.
	ffmpeg := fakeFFmpeg(t, "cuda vaapi", `cat > /dev/null
case " $* " in
*" rawvideo "*)
	if [ "${*#*cuda}" != "$*" ]; then
		echo 'CUDA failed' >&2
		exit 1
	fi
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	exit 0
	;;
esac
printf 'encoded video'
exit 0
`)
	g := New(ffmpeg, slog.New(slog.DiscardHandler))
	g.dev, g.sys = dev, sys
	g.Set(context.Background(), Auto)
	s := g.Status()
	if !s.Active || s.Device != "AMD (VAAPI, renderD130)" {
		t.Fatalf("status = %+v, want the AMD card after NVIDIA failed", s)
	}
}

func TestSetAgainPicksUpACardThatStartsWorking(t *testing.T) {
	dir := t.TempDir()
	sentinel := filepath.Join(dir, "works")
	ffmpeg := fakeFFmpeg(t, "cuda", `cat > /dev/null
case " $* " in
*" rawvideo "*)
	if [ ! -f `+sentinel+` ]; then
		echo 'the driver is not loaded yet' >&2
		exit 1
	fi
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	exit 0
	;;
esac
printf 'encoded video'
exit 0
`)
	g := New(ffmpeg, slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	if s := g.Status(); s.Active {
		t.Fatalf("the card worked too soon: %+v", s)
	}
	if err := os.WriteFile(sentinel, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	g.Set(context.Background(), NVIDIA)
	if s := g.Status(); !s.Active {
		t.Fatalf("the second try did not use the card: %+v", s)
	}
}

func closed(ch <-chan struct{}) bool {
	select {
	case <-ch:
		return true
	default:
		return false
	}
}

func TestChanged(t *testing.T) {
	g := New(working(t), slog.New(slog.DiscardHandler))
	g.Set(context.Background(), Off)
	ch := g.Changed()
	if closed(ch) {
		t.Fatal("Changed closed though nothing changed")
	}
	g.Set(context.Background(), Off) // the same answer: no change
	if closed(ch) {
		t.Fatal("Changed closed when the setting stayed off")
	}
	g.Set(context.Background(), NVIDIA)
	if !closed(ch) {
		t.Fatal("Changed did not close when the card was turned on")
	}
	if closed(g.Changed()) {
		t.Fatal("the channel after the change is already closed")
	}
}

func TestOneWarningWhenTheCardCannotBeUsed(t *testing.T) {
	var buf bytes.Buffer
	log := slog.New(slog.NewTextHandler(&buf, nil))
	g := New(fakeFFmpeg(t, "vaapi", decodeOrEncode), log)
	g.dev, g.sys = t.TempDir(), t.TempDir() // no cards at all
	g.Set(context.Background(), Auto)
	if n := strings.Count(buf.String(), "level=WARN"); n != 1 {
		t.Fatalf("%d warning lines, want one:\n%s", n, buf.String())
	}
}

func TestFailedCamerasFallBack(t *testing.T) {
	ctx := context.Background()
	g := workingGPU(t)
	g.Failed("yard", errors.New("decoding broke"))
	if g.Decoder(ctx, "yard") != nil {
		t.Fatal("a camera the card failed still got the card")
	}
	if g.Decoder(ctx, "door") == nil {
		t.Fatal("another camera lost the card too")
	}
	fallbacks := g.Status().Fallbacks
	if len(fallbacks) != 1 || fallbacks[0].Camera != "yard" || !strings.Contains(fallbacks[0].Reason, "decoding broke") {
		t.Fatalf("fallbacks = %+v", fallbacks)
	}

	// After the cooldown the camera tries the card again.
	g.mu.Lock()
	g.failed["yard"] = failure{reason: "decoding broke", until: time.Now().Add(-time.Second)}
	g.mu.Unlock()
	if g.Decoder(ctx, "yard") == nil {
		t.Fatal("the camera did not get the card back after the cooldown")
	}

	// A new setting clears the failures.
	g.Failed("yard", errors.New("again"))
	g.Set(ctx, NVIDIA)
	if g.Decoder(ctx, "yard") == nil || len(g.Status().Fallbacks) != 0 {
		t.Fatalf("Set kept the failure: %+v", g.Status())
	}
}

func TestUsing(t *testing.T) {
	g := workingGPU(t)
	done := g.Using("yard")
	if cams := g.Status().Cameras; !slices.Equal(cams, []string{"yard"}) {
		t.Fatalf("cameras = %q", cams)
	}
	done()
	done() // harmless the second time
	if cams := g.Status().Cameras; len(cams) != 0 {
		t.Fatalf("cameras after done = %q", cams)
	}
	// Cameras are reported in order, and two can be on the card at once.
	one, two := g.Using("yard"), g.Using("door")
	defer one()
	defer two()
	if cams := g.Status().Cameras; !slices.Equal(cams, []string{"door", "yard"}) {
		t.Fatalf("cameras = %q", cams)
	}
}

func TestNilGPUIsTheCPU(t *testing.T) {
	var g *GPU
	ctx := context.Background()
	if g.Decoder(ctx, "yard") != nil || g.Encoder(ctx, "yard") != nil {
		t.Fatal("a nil GPU offered a card")
	}
	if g.Changed() != nil {
		t.Fatal("a nil GPU has a change channel")
	}
	g.Failed("yard", errors.New("nothing"))
	done := g.Using("yard")
	done()
}

func TestDecoderWaitsForTheFirstSet(t *testing.T) {
	g := New(working(t), slog.New(slog.DiscardHandler))
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if d := g.Decoder(ctx, "yard"); d != nil {
		t.Fatalf("got %v before any Set", d)
	}
	g.Set(context.Background(), NVIDIA)
	if d := g.Decoder(context.Background(), "yard"); d == nil {
		t.Fatal("no card after Set")
	}
}

func TestComplaintKeepsBothEnds(t *testing.T) {
	var c Complaint
	line := "decoder: rtsp://user:secret@camera/stream is not reachable\n"
	long := line + strings.Repeat("and then it only repeated that it failed\n", 100)
	if n, err := c.Write([]byte(long)); n != len(long) || err != nil {
		t.Fatalf("Write = %d, %v, want %d, nil", n, err, len(long))
	}
	if len(c.first) != complaintPart || len(c.last) != complaintPart {
		t.Fatalf("kept %d and %d bytes, want %d at each end", len(c.first), len(c.last), complaintPart)
	}
	if string(c.first) != long[:complaintPart] {
		t.Fatalf("first = %q, want the start %q", c.first, long[:complaintPart])
	}
	if string(c.last) != long[len(long)-complaintPart:] {
		t.Fatalf("last = %q, want the end %q", c.last, long[len(long)-complaintPart:])
	}
	got := c.Explain(errors.New("ffmpeg failed")).Error()
	if strings.Contains(got, "secret") || !strings.Contains(got, "rtsp://*:*@camera/stream") {
		t.Fatalf("Explain = %q, want the password redacted", got)
	}
	if c.Explain(nil) != nil {
		t.Fatal("Explain made an error out of none")
	}
}

func TestComplaintFindsACauseAtTheEnd(t *testing.T) {
	var c Complaint
	noise := strings.Repeat("Could not find ref with POC 24\n", 200) // over 5 KB
	cause := "[hevc @ 0x1] hardware accelerator failed to decode picture\n"
	if n, err := c.Write([]byte(noise + cause)); n != len(noise+cause) || err != nil {
		t.Fatalf("Write = %d, %v, want %d, nil", n, err, len(noise+cause))
	}
	got := c.Explain(errors.New("ffmpeg failed")).Error()
	if !strings.Contains(got, "the camera's video may be damaged") {
		t.Fatalf("Explain = %q, want the damaged video hint", got)
	}
}

func TestComplaintExplainsANon8BitPicture(t *testing.T) {
	var c Complaint
	line := "[hwdownload @ 0x1] Invalid output format nv12 for hwframe download.\n"
	if n, err := c.Write([]byte(line)); n != len(line) || err != nil {
		t.Fatalf("Write = %d, %v, want %d, nil", n, err, len(line))
	}
	got := c.Explain(errors.New("ffmpeg failed")).Error()
	if !strings.Contains(got, "not 8-bit") {
		t.Fatalf("Explain = %q, want the 8-bit hint", got)
	}
}

func TestComplaintKeepsTheSameBytesHoweverWritten(t *testing.T) {
	input := make([]byte, 5000)
	for i := range input {
		input[i] = byte('a' + i%26)
	}
	var one Complaint
	if n, err := one.Write(input); n != len(input) || err != nil {
		t.Fatalf("one Write = %d, %v, want %d, nil", n, err, len(input))
	}
	for _, size := range []int{1, 7, 512, 1024} {
		var many Complaint
		for i := 0; i < len(input); i += size {
			p := input[i:min(i+size, len(input))]
			if n, err := many.Write(p); n != len(p) || err != nil {
				t.Fatalf("Write of %d bytes = %d, %v, want %d, nil", len(p), n, err, len(p))
			}
		}
		if !bytes.Equal(one.first, many.first) || !bytes.Equal(one.last, many.last) {
			t.Fatalf("writes of %d bytes kept different bytes than one write", size)
		}
	}
}

func TestComplaintWriteTakesEverything(t *testing.T) {
	var c Complaint
	for _, size := range []int{0, 1, 1000, 1023, 1024, 1025, 2048, 5000} {
		p := bytes.Repeat([]byte("x"), size)
		if n, err := c.Write(p); n != size || err != nil {
			t.Errorf("Write of %d bytes = %d, %v, want %d, nil", size, n, err, size)
		}
	}
}

// countingFFmpeg is a fake ffmpeg that logs every call, so a test can tell
// whether a card was probed at all.
func countingFFmpeg(t *testing.T) (ffmpeg, calls string) {
	t.Helper()
	dir := t.TempDir()
	ffmpeg, calls = filepath.Join(dir, "ffmpeg"), filepath.Join(dir, "calls")
	writeScript(t, ffmpeg, `printf '%s\n' "$*" >> "`+calls+`"
for a in "$@"; do
	if [ "$a" = "-hwaccels" ]; then
		echo cuda vaapi
		exit 0
	fi
done
cat > /dev/null
case " $* " in
*" rawvideo "*)
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	;;
*)
	printf 'encoded video'
	;;
esac
exit 0
`)
	return ffmpeg, calls
}

// runs counts the ffmpeg calls made so far.
func runs(t *testing.T, calls string) int {
	t.Helper()
	b, err := os.ReadFile(calls)
	if errors.Is(err, os.ErrNotExist) {
		return 0
	}
	if err != nil {
		t.Fatal(err)
	}
	return strings.Count(string(b), "\n")
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestCamerasChooseTheirOwnCard(t *testing.T) {
	ctx := context.Background()
	g := New(working(t), slog.New(slog.DiscardHandler))

	// The default is off, but this camera asked for NVIDIA.
	g.SetAll(ctx, Off, map[string]string{"yard": NVIDIA})
	if g.Decoder(ctx, "yard") == nil {
		t.Fatal("the camera with its own choice got no card")
	}
	if g.Decoder(ctx, "door") != nil {
		t.Fatal("a camera without a choice got a card though the default is off")
	}

	// The other way round: the default is NVIDIA, but this camera is off.
	g.SetAll(ctx, NVIDIA, map[string]string{"yard": Off})
	if g.Decoder(ctx, "yard") != nil {
		t.Fatal("a camera set to off got the default's card")
	}
	if g.Decoder(ctx, "door") == nil {
		t.Fatal("a camera following the default got no card")
	}

	// An empty choice follows the default.
	g.SetAll(ctx, NVIDIA, map[string]string{"yard": ""})
	if g.Decoder(ctx, "yard") == nil {
		t.Fatal("an empty choice did not follow the default")
	}
}

func TestTwoCamerasOnDifferentCards(t *testing.T) {
	dev, sys := fakeDrm(t)
	g := New(working(t), slog.New(slog.DiscardHandler))
	g.dev, g.sys = dev, sys
	g.SetAll(context.Background(), Off, map[string]string{"yard": NVIDIA, "door": AMD})

	yard, door := g.Decoder(context.Background(), "yard"), g.Decoder(context.Background(), "door")
	if yard == nil || door == nil {
		t.Fatalf("yard = %v, door = %v, want a card for each", yard, door)
	}
	if yard.String() != "NVIDIA (CUDA)" || door.String() != "AMD (VAAPI, renderD130)" {
		t.Fatalf("yard = %v, door = %v, want the NVIDIA and the AMD card", yard, door)
	}
	if yard.Same(door) {
		t.Fatal("two cameras on different cards got the same device")
	}
}

func TestNothingIsProbedWhileOff(t *testing.T) {
	ffmpeg, calls := countingFFmpeg(t)
	g := New(ffmpeg, slog.New(slog.DiscardHandler))
	g.SetAll(context.Background(), Off, nil)
	if n := runs(t, calls); n != 0 {
		t.Fatalf("%d ffmpeg runs while everything is off, want none", n)
	}
}

func TestSetCamerasProbesOnlyWhatIsNotInUse(t *testing.T) {
	ctx := context.Background()
	dev, sys := fakeDrm(t)
	ffmpeg, calls := countingFFmpeg(t)
	g := New(ffmpeg, slog.New(slog.DiscardHandler))
	g.dev, g.sys = dev, sys

	g.SetAll(ctx, NVIDIA, nil)
	first := runs(t, calls)
	if first == 0 {
		t.Fatal("the default card was not probed")
	}

	// NVIDIA is already in use, so a camera joining it probes nothing.
	g.SetCameras(ctx, map[string]string{"yard": NVIDIA})
	if n := runs(t, calls); n != first {
		t.Fatalf("%d ffmpeg runs after adding a camera to the card in use, want %d", n, first)
	}

	// AMD is new.
	g.SetCameras(ctx, map[string]string{"yard": AMD})
	second := runs(t, calls)
	if second <= first {
		t.Fatalf("%d ffmpeg runs after choosing a new card, want more than %d", second, first)
	}

	// The same choices again do nothing, and tell nobody.
	changed := g.Changed()
	g.SetCameras(ctx, map[string]string{"yard": AMD})
	if closed(changed) {
		t.Fatal("Changed closed though the choices stayed the same")
	}
	if n := runs(t, calls); n != second {
		t.Fatalf("%d ffmpeg runs after the same choices again, want %d", n, second)
	}
}

func TestSetCamerasClearsOnlyTheChangedCamerasFailure(t *testing.T) {
	ctx := context.Background()
	g := workingGPU(t)
	dev, sys := fakeDrm(t)
	g.dev, g.sys = dev, sys
	g.Failed("yard", errors.New("yard broke"))
	g.Failed("door", errors.New("door broke"))

	g.SetCameras(ctx, map[string]string{"yard": AMD})
	fb := g.Status().Fallbacks
	if len(fb) != 1 || fb[0].Camera != "door" || !strings.Contains(fb[0].Reason, "door broke") {
		t.Fatalf("fallbacks = %+v, want only door", fb)
	}
	if g.Decoder(ctx, "yard") == nil {
		t.Fatal("the camera whose choice changed did not get its new card")
	}
	if g.Decoder(ctx, "door") != nil {
		t.Fatal("the failure of another camera was cleared too")
	}

	// Setting the default again clears them all.
	g.Set(ctx, NVIDIA)
	if fb := g.Status().Fallbacks; len(fb) != 0 {
		t.Fatalf("fallbacks after Set = %+v, want none", fb)
	}
	if g.Decoder(ctx, "door") == nil {
		t.Fatal("door did not get the card back")
	}
}

func TestDecoderKeepsTheOldChoiceWhileACardIsTried(t *testing.T) {
	dir := t.TempDir()
	gate, started := filepath.Join(dir, "gate"), filepath.Join(dir, "started")
	ffmpeg := fakeFFmpeg(t, "cuda vaapi", `cat > /dev/null
if [ -f `+gate+` ]; then
	touch `+started+`
	while [ -f `+gate+` ]; do sleep 0.01; done
fi
case " $* " in
*" rawvideo "*)
	dd if=/dev/zero bs=86400 count=1 2>/dev/null
	;;
*)
	printf 'encoded video'
	;;
esac
exit 0
`)
	g := New(ffmpeg, slog.New(slog.DiscardHandler))
	g.Set(context.Background(), NVIDIA)
	old := g.Decoder(context.Background(), "yard")
	if old == nil {
		t.Fatal("the first card did not work")
	}
	g.dev, g.sys = fakeDrm(t) // so that the AMD card has a render node to try

	if err := os.WriteFile(gate, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		g.SetAll(context.Background(), AMD, nil)
	}()
	waitFor(t, "the new card to be probed", func() bool { _, err := os.Stat(started); return err == nil })

	// The probe is stuck, but the camera still gets what is in use.
	if now := g.Decoder(context.Background(), "yard"); !now.Same(old) {
		t.Fatalf("Decoder answered %v while %v was still in use", now, old)
	}

	if err := os.Remove(gate); err != nil {
		t.Fatal(err)
	}
	<-done
}

func TestStatusShowsTheDefaultAndTheCamerasChoices(t *testing.T) {
	ctx := context.Background()
	dev, sys := fakeDrm(t)
	g := New(working(t), slog.New(slog.DiscardHandler))
	g.dev, g.sys = dev, sys
	g.SetAll(ctx, NVIDIA, map[string]string{"yard": AMD, "door": ""})

	s := g.Status()
	if s.Mode != NVIDIA || s.Device != "NVIDIA (CUDA)" || !s.Active {
		t.Fatalf("status = %+v, want the default NVIDIA card", s)
	}
	if len(s.Own) != 1 || s.Own["yard"] != AMD {
		t.Fatalf("own = %v, want only yard on AMD", s.Own)
	}
	if c := s.Choices[NVIDIA]; !c.Active || c.Device != "NVIDIA (CUDA)" {
		t.Fatalf("choices[nvidia] = %+v", c)
	}
	if c := s.Choices[AMD]; !c.Active || c.Device != "AMD (VAAPI, renderD130)" {
		t.Fatalf("choices[amd] = %+v", c)
	}
}

func TestDeviceSame(t *testing.T) {
	amd := &Device{Vendor: AMD, Node: "/dev/dri/renderD130"}
	for _, c := range []struct {
		name string
		a, b *Device
		want bool
	}{
		{"both CPU", nil, nil, true},
		{"CPU and card", nil, &Device{Vendor: NVIDIA}, false},
		{"card and CPU", &Device{Vendor: NVIDIA}, nil, false},
		{"the same card", amd, &Device{Vendor: AMD, Node: "/dev/dri/renderD130"}, true},
		{"another node", amd, &Device{Vendor: AMD, Node: "/dev/dri/renderD128"}, false},
		{"another vendor", amd, &Device{Vendor: NVIDIA}, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := c.a.Same(c.b); got != c.want || c.b.Same(c.a) != c.want {
				t.Fatalf("Same = %v and %v, want %v", c.a.Same(c.b), c.b.Same(c.a), c.want)
			}
		})
	}
}
