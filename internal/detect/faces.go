package detect

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
)

// FaceEmbedSize is the length of the fingerprint a face model gives.
const FaceEmbedSize = 256

// ErrNoFaceModel says the detector cannot look for faces.
var ErrNoFaceModel = errors.New("the detector has no face models")

// Face is a face a Remote detector found.
type Face struct {
	Box       Box // in the pixels of the picture sent
	Score     float64
	Embedding []float32
}

// Faces asks the detector for the faces in a packed BGR picture.
func (r *Remote) Faces(ctx context.Context, bgr []byte, w, h int) ([]Face, error) {
	if w <= 0 || h <= 0 || len(bgr) != w*h*3 {
		return nil, fmt.Errorf("detector: %d bytes are not a %dx%d picture", len(bgr), w, h)
	}
	url := fmt.Sprintf("%s/faces?w=%d&h=%d", r.URL, w, h)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(bgr))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	res, err := r.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	// A detector without the models answers 400, as it does for any path it
	// does not know.
	if res.StatusCode == http.StatusBadRequest || res.StatusCode == http.StatusNotFound {
		return nil, ErrNoFaceModel
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("detector: %s", res.Status)
	}
	var body struct {
		Faces []struct {
			Score     float64    `json:"score"`
			Box       [4]float64 `json:"box"`
			Embedding []float32  `json:"embedding"`
		} `json:"faces"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("detector: %w", err)
	}
	var out []Face
	for _, f := range body.Faces {
		box := Box{int(f.Box[0] * float64(w)), int(f.Box[1] * float64(h)), int(f.Box[2] * float64(w)), int(f.Box[3] * float64(h))}.Clamp(w, h)
		if !box.Empty() && len(f.Embedding) == FaceEmbedSize {
			out = append(out, Face{Box: box, Score: f.Score, Embedding: f.Embedding})
		}
	}
	return out, nil
}
