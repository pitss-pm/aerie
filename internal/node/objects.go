package node

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"os/exec"
	"slices"
	"time"

	"aerie/internal/detect"
	"aerie/internal/motion"
)

const (
	// regionMin is the smallest square of the analysed picture given to the
	// detector: smaller ones are enlarged too much to be recognised.
	regionMin = 300
	// maxRegions bounds the work one picture can cause.
	maxRegions = 4
	// idleLook is how often tracked objects are looked at while nothing moves.
	idleLook = time.Second
	// detectorRetry is how long motion stands in after the detector failed.
	detectorRetry = 10 * time.Second
)

// objectJob is one analysed picture waiting for the object detector.
type objectJob struct {
	at    time.Time
	frame []byte // I420, owned by the job
	w, h  int
	boxes []motion.Box
}

// objectQueue returns the camera's detector queue, starting its worker the
// first time. It holds one picture: a detector that falls behind skips some
// rather than delaying motion analysis.
func (n *Node) objectQueue(camera string) chan objectJob {
	n.trackMu.Lock()
	defer n.trackMu.Unlock()
	q := n.objectQueues[camera]
	if q == nil {
		q = make(chan objectJob, 1)
		n.objectQueues[camera] = q
		go func() {
			var looked time.Time
			for job := range q {
				n.findObjects(camera, job, &looked)
			}
		}()
	}
	return q
}

// detectorUp tells whether to ask the detector, or let motion stand in.
func (n *Node) detectorUp() bool {
	return n.detector != nil && time.Now().UnixNano() >= n.detectorDown.Load()
}

// findObjects looks for objects where something moved and where objects are
// already followed.
func (n *Node) findObjects(camera string, job objectJob, looked *time.Time) {
	var areas []detect.Box
	for _, b := range job.boxes {
		areas = append(areas, detect.Box{X1: b.X1, Y1: b.Y1, X2: b.X2, Y2: b.Y2})
	}
	moving := len(areas) > 0
	n.trackMu.Lock()
	if tr := n.trackers[camera]; tr != nil {
		for _, t := range tr.Tracks() {
			areas = append(areas, t.Box)
		}
	}
	n.trackMu.Unlock()
	if len(areas) == 0 || !moving && job.at.Sub(*looked) < idleLook {
		return
	}
	*looked = job.at

	f := frameOf(job.frame, job.w, job.h)
	var found []detect.Detection
	for _, r := range regions(areas, job.w, job.h) {
		ds, err := n.detector.Find(context.Background(), f, r.X1, r.Y1, r.X2-r.X1)
		if err != nil {
			if n.detectorDown.Swap(time.Now().Add(detectorRetry).UnixNano()) == 0 {
				n.log.Warn("the object detector does not answer; keeping motion events until it does", "err", err)
			}
			n.motionDetections(camera, job.at, job.frame, job.w, job.h, job.boxes)
			return
		}
		found = append(found, ds...)
	}
	if n.detectorDown.Swap(0) != 0 {
		n.log.Info("the object detector answers again")
	}
	n.follow(camera, job.at, job.frame, job.w, job.h, n.wanted(camera, found))
}

// wanted keeps the confident detections of the labels looked for.
func (n *Node) wanted(camera string, found []detect.Detection) []detect.Detection {
	cfg := n.cfg.Node.Detector
	extras := n.Extras()
	cam := n.Pool().Cameras[camera]
	labels := cam.Detection.Labels
	if len(labels) == 0 {
		labels = cfg.Labels
	}
	out := found[:0]
	for _, d := range found {
		if d.Score >= cfg.MinScore && slices.Contains(labels, d.Label) && extras.TypeOn(d.Label) {
			out = append(out, d)
		}
	}
	return detect.NMS(out, 0.45)
}

// regions picks the squares of the picture to show the detector, large enough
// to hold each area and overlapping as little as they can.
func regions(areas []detect.Box, w, h int) []detect.Box {
	slices.SortStableFunc(areas, func(a, b detect.Box) int { return b.Area() - a.Area() })
	var out []detect.Box
	for _, a := range areas {
		if a.Empty() || slices.ContainsFunc(out, func(r detect.Box) bool {
			return a.X1 >= r.X1 && a.Y1 >= r.Y1 && a.X2 <= r.X2 && a.Y2 <= r.Y2
		}) {
			continue
		}
		side := max(regionMin, max(a.X2-a.X1, a.Y2-a.Y1)*7/5)
		side = min(side, max(w, h))
		// Centred on the area, and moved inside the picture where it fits.
		place := func(c, size int) int {
			if side >= size {
				return (size - side) / 2
			}
			return max(0, min(c-side/2, size-side))
		}
		x, y := place((a.X1+a.X2)/2, w), place((a.Y1+a.Y2)/2, h)
		out = append(out, detect.Box{X1: x, Y1: y, X2: x + side, Y2: y + side})
		if len(out) == maxRegions {
			break
		}
	}
	return out
}

// frameOf views an analysed picture: luma alone, or all of I420.
func frameOf(b []byte, w, h int) detect.Frame {
	f := detect.Frame{W: w, H: h, Y: b[:w*h]}
	if c := (w / 2) * (h / 2); len(b) >= w*h+2*c {
		f.U, f.V = b[w*h:w*h+c], b[w*h+c:w*h+2*c]
	}
	return f
}

// imageOf is a picture as an image, in colour when it has it.
func imageOf(f detect.Frame) image.Image {
	r := image.Rect(0, 0, f.W, f.H)
	if len(f.U) == 0 {
		return &image.Gray{Pix: f.Y, Stride: f.W, Rect: r}
	}
	return &image.YCbCr{Y: f.Y, Cb: f.U, Cr: f.V, YStride: f.W, CStride: f.W / 2, SubsampleRatio: image.YCbCrSubsampleRatio420, Rect: r}
}

// jpegOf encodes the part of a picture inside box; nil for nothing.
func jpegOf(img image.Image, box image.Rectangle) []byte {
	box = box.Intersect(img.Bounds())
	sub, ok := img.(interface {
		SubImage(image.Rectangle) image.Image
	})
	if box.Empty() || !ok {
		return nil
	}
	var buf bytes.Buffer
	if jpeg.Encode(&buf, sub.SubImage(box), &jpeg.Options{Quality: 80}) != nil {
		return nil
	}
	return buf.Bytes()
}

// around grows a box by a fifth on every side, for a thumbnail.
func around(b detect.Box) image.Rectangle {
	dx, dy := (b.X2-b.X1)/5, (b.Y2-b.Y1)/5
	return image.Rect(b.X1-dx, b.Y1-dy, b.X2+dx, b.Y2+dy)
}

// sharpFrame decodes the newest keyframe in memory at the camera's own size,
// which is what faces need: the analysed picture is far too small for them.
func (n *Node) sharpFrame(camera string) (detect.Frame, bool) {
	ring := n.store.Get(camera)
	if ring == nil || !n.hasFFmpeg {
		return detect.Frame{}, false
	}
	segs := ring.Segments()
	for i, tries := len(segs)-1, 0; i >= 0 && tries < 2; i-- {
		seg := ring.Segment(segs[i].Seq)
		if seg == nil || !seg.Keyframe {
			continue
		}
		tries++
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		cmd := exec.CommandContext(ctx, n.cfg.Node.FFmpegPath, "-hide_banner", "-loglevel", "error", "-threads", "1",
			"-skip_frame", "nokey", "-f", "mpegts", "-i", "pipe:0", "-an", "-fps_mode", "passthrough",
			"-pix_fmt", "yuvj420p", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1")
		var out bytes.Buffer
		cmd.Stdin, cmd.Stdout = seg.Tail(), &out
		cmd.Run() // the open segment may end mid frame; whole pictures still count
		cancel()
		// A JPEG starts with FFD8FF, which cannot occur inside its data.
		j := bytes.LastIndex(out.Bytes(), []byte{0xff, 0xd8, 0xff})
		if j < 0 {
			continue
		}
		img, err := jpeg.Decode(bytes.NewReader(out.Bytes()[j:]))
		if f, ok := frameFrom(img); err == nil && ok {
			return f, true
		}
	}
	return detect.Frame{}, false
}

// frameFrom packs a decoded 4:2:0 picture.
func frameFrom(img image.Image) (detect.Frame, bool) {
	m, ok := img.(*image.YCbCr)
	if !ok || m.SubsampleRatio != image.YCbCrSubsampleRatio420 {
		return detect.Frame{}, false
	}
	w, h := m.Rect.Dx()&^1, m.Rect.Dy()&^1
	f := detect.Frame{W: w, H: h, Y: make([]byte, w*h), U: make([]byte, w*h/4), V: make([]byte, w*h/4)}
	for y := range h {
		copy(f.Y[y*w:(y+1)*w], m.Y[y*m.YStride:])
	}
	for y := range h / 2 {
		copy(f.U[y*w/2:(y+1)*w/2], m.Cb[y*m.CStride:])
		copy(f.V[y*w/2:(y+1)*w/2], m.Cr[y*m.CStride:])
	}
	return f, true
}
