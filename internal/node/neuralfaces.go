package node

import (
	"context"
	"errors"
	"image"
	"image/color"

	"aerie/internal/detect"
	"aerie/internal/faces"
)

// Faces are found by the detector's face models when it has them, and by the
// built-in cascade when it has not.

const (
	// faceMinScore is how sure the model must be that it sees a face.
	faceMinScore = 0.6
	// faceMaxSide bounds the picture sent to the face models.
	faceMaxSide = 1280
)

// neuralFaces asks the detector for the faces inside box of a picture. ok is
// false when there is no face model to ask, and the cascade is to be used.
func (n *Node) neuralFaces(f detect.Frame, box detect.Box, minSize int) (out []faces.FaceInput, ok bool) {
	box = box.Clamp(f.W, f.H)
	if n.detector == nil || box.Empty() {
		return nil, false
	}
	bw, bh := box.X2-box.X1, box.Y2-box.Y1
	w, h := bw, bh
	if long := max(w, h); long > faceMaxSide {
		w, h = max(1, w*faceMaxSide/long), max(1, h*faceMaxSide/long)
	}
	found, err := n.detector.Faces(context.Background(), detect.Crop(f, box, w, h), w, h)
	if errors.Is(err, detect.ErrNoFaceModel) {
		return nil, false
	}
	if err != nil {
		// The models are there but busy or unreachable: skip this picture
		// rather than add a face the other way, which cannot be compared.
		n.log.Debug("cannot look for faces", "err", err)
		return nil, true
	}
	for _, d := range found {
		// Back to the pixels of the whole picture.
		x1, y1 := box.X1+d.Box.X1*bw/w, box.Y1+d.Box.Y1*bh/h
		x2, y2 := box.X1+d.Box.X2*bw/w, box.Y1+d.Box.Y2*bh/h
		if d.Score < faceMinScore || max(x2-x1, y2-y1) < minSize {
			continue
		}
		out = append(out, faces.FaceInput{
			Embedding: faces.Descriptor(d.Embedding),
			Thumbnail: faces.ThumbnailGray(f.Y, f.W, f.H, faces.Box{X1: x1, Y1: y1, X2: x2, Y2: y2}, faces.ThumbnailSize),
		})
	}
	return out, true
}

// EnrollPicture finds the clearest face of an uploaded picture, as the camera
// pictures are searched, so that the two can be compared.
func (n *Node) EnrollPicture(img image.Image) (faces.FaceInput, bool) {
	minSize := n.Extras().Sensitivity.Effective().FaceMinSize
	gray, w, h := faces.GrayOf(img)
	if n.detector != nil && w > 0 && h > 0 {
		f := detect.Frame{W: w, H: h, Y: gray}
		// Colour matters to the model, so send it as it is.
		sw, sh := w, h
		if long := max(w, h); long > faceMaxSide {
			sw, sh = max(1, w*faceMaxSide/long), max(1, h*faceMaxSide/long)
		}
		found, err := n.detector.Faces(context.Background(), bgrOf(img, sw, sh), sw, sh)
		if err == nil {
			var best detect.Face
			for _, d := range found {
				if d.Score >= faceMinScore && d.Score > best.Score {
					best = d
				}
			}
			if best.Score == 0 {
				return faces.FaceInput{}, false
			}
			b := faces.Box{X1: best.Box.X1 * w / sw, Y1: best.Box.Y1 * h / sh, X2: best.Box.X2 * w / sw, Y2: best.Box.Y2 * h / sh}
			return faces.FaceInput{Embedding: best.Embedding, Thumbnail: faces.ThumbnailGray(f.Y, w, h, b, faces.ThumbnailSize)}, true
		}
		if !errors.Is(err, detect.ErrNoFaceModel) {
			return faces.FaceInput{}, false
		}
	}
	dets := faces.DetectGray(gray, w, h, minSize)
	if len(dets) == 0 {
		return faces.FaceInput{}, false
	}
	emb := faces.EmbedGray(gray, w, h, dets[0].Box)
	return faces.FaceInput{Embedding: emb, Thumbnail: faces.ThumbnailGray(gray, w, h, dets[0].Box, faces.ThumbnailSize)}, len(emb) > 0
}

// bgrOf resizes a picture to w x h packed BGR.
func bgrOf(img image.Image, w, h int) []byte {
	b := img.Bounds()
	out := make([]byte, w*h*3)
	for y := range h {
		for x := range w {
			c := color.RGBAModel.Convert(img.At(b.Min.X+x*b.Dx()/w, b.Min.Y+y*b.Dy()/h)).(color.RGBA)
			o := (y*w + x) * 3
			out[o], out[o+1], out[o+2] = c.B, c.G, c.R
		}
	}
	return out
}
