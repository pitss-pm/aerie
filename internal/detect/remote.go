package detect

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// RemoteSize is the side of the square picture a Remote detector takes.
const RemoteSize = 300

// Remote asks an object detector over HTTP (see detector/detector.py).
type Remote struct {
	URL    string
	Client *http.Client
}

// NewRemote returns a detector at url.
func NewRemote(url string) *Remote {
	return &Remote{URL: strings.TrimRight(url, "/"), Client: &http.Client{Timeout: 2 * time.Second}}
}

// Find runs the detector on the square of f at (x, y) with the given side,
// which may reach past the picture, and returns what it found in f's pixels.
func (r *Remote) Find(ctx context.Context, f Frame, x, y, side int) ([]Detection, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.URL+"/detect", bytes.NewReader(Square(f, x, y, side, RemoteSize)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	res, err := r.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("detector: %s", res.Status)
	}
	var body struct {
		Objects [][]any `json:"objects"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("detector: %w", err)
	}
	var out []Detection
	for _, o := range body.Objects {
		if len(o) != 6 {
			return nil, fmt.Errorf("detector: an object has %d values, not 6", len(o))
		}
		label, ok := o[0].(string)
		var v [5]float64
		for i := range v {
			n, isNum := o[i+1].(float64)
			v[i], ok = n, ok && isNum
		}
		if !ok {
			return nil, fmt.Errorf("detector: malformed object")
		}
		box := Box{x + int(v[1]*float64(side)), y + int(v[2]*float64(side)), x + int(v[3]*float64(side)), y + int(v[4]*float64(side))}.Clamp(f.W, f.H)
		if !box.Empty() {
			out = append(out, Detection{Label: label, Score: v[0], Box: box})
		}
	}
	return out, nil
}

// Info is what the detector says about itself. Older detectors leave out
// Runtime and Reason.
type Info struct {
	Device  string `json:"device"`
	Model   string `json:"model"`
	Runtime string `json:"runtime,omitempty"`
	// Reason says why it is not on the graphics card it was asked to use.
	Reason string `json:"reason,omitempty"`
}

// Info asks what the detector runs on.
func (r *Remote) Info(ctx context.Context) (Info, error) {
	var info Info
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.URL+"/", nil)
	if err != nil {
		return info, err
	}
	res, err := r.Client.Do(req)
	if err != nil {
		return info, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return info, fmt.Errorf("detector: %s", res.Status)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&info); err != nil {
		return info, fmt.Errorf("detector: %w", err)
	}
	return info, nil
}

// The size of the picture of a person a re-identification model takes.
const (
	PersonWidth  = 128
	PersonHeight = 256
)

// Embed asks the detector for the fingerprint of the person inside box. It
// fails if the detector has no re-identification model.
func (r *Remote) Embed(ctx context.Context, f Frame, box Box) ([]float32, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.URL+"/embed", bytes.NewReader(Crop(f, box, PersonWidth, PersonHeight)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	res, err := r.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("detector: %s", res.Status)
	}
	var body struct {
		Embedding []float32 `json:"embedding"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("detector: %w", err)
	}
	if len(body.Embedding) == 0 {
		return nil, fmt.Errorf("detector: no embedding")
	}
	return body.Embedding, nil
}

// Square cuts a square out of an I420 (or gray) picture and resizes it to
// size x size packed BGR. What lies outside the picture is black.
func Square(f Frame, x, y, side, size int) []byte {
	return Crop(f, Box{x, y, x + side, y + side}, size, size)
}

// Crop cuts a box out of an I420 (or gray) picture and resizes it to width x
// height packed BGR. What lies outside the picture is black.
func Crop(f Frame, box Box, width, height int) []byte {
	out := make([]byte, width*height*3)
	bw, bh := box.X2-box.X1, box.Y2-box.Y1
	if bw <= 0 || bh <= 0 || f.W <= 0 || f.H <= 0 {
		return out
	}
	colour := len(f.U) > 0 && len(f.U) >= (f.W/2)*(f.H/2) && len(f.V) >= (f.W/2)*(f.H/2)
	for j := range height {
		sy := box.Y1 + (2*j+1)*bh/(2*height)
		if sy < 0 || sy >= f.H {
			continue
		}
		for i := range width {
			sx := box.X1 + (2*i+1)*bw/(2*width)
			if sx < 0 || sx >= f.W {
				continue
			}
			c := 1.164 * max(float64(f.Y[sy*f.W+sx])-16, 0)
			u, v := 0.0, 0.0
			if colour {
				k := min(sy/2, f.H/2-1)*(f.W/2) + min(sx/2, f.W/2-1)
				u, v = float64(f.U[k])-128, float64(f.V[k])-128
			}
			o := (j*width + i) * 3
			out[o], out[o+1], out[o+2] = clamp8(c+2.112*u), clamp8(c-0.213*u-0.533*v), clamp8(c+1.793*v)
		}
	}
	return out
}
