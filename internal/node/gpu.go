package node

import (
	"cmp"
	"context"
	"maps"
	"strings"
	"time"

	"aerie/internal/config"
	"aerie/internal/detect"
	"aerie/internal/hwaccel"
	"aerie/internal/redact"
)

// GPU decides whether ffmpeg uses a graphics card.
func (n *Node) GPU() *hwaccel.GPU { return n.gpu }

// gpuChoices are the cameras that choose a graphics card themselves.
func gpuChoices(p *config.PoolConfig) map[string]string {
	own := map[string]string{}
	for name, cam := range p.Cameras {
		if cam.GPU != "" {
			own[name] = cam.GPU
		}
	}
	return own
}

// followGPU takes over the cameras' choices after the pool changed, which can
// also happen on another node of the mesh.
func (n *Node) followGPU() {
	n.gpuMu.Lock()
	defer n.gpuMu.Unlock()
	n.gpu.SetCameras(context.Background(), gpuChoices(n.Pool()))
}

// GPUStatus is what does the heavy work on this node.
type GPUStatus struct {
	hwaccel.Status
	// All are the cameras that can choose.
	All []string `json:"all_cameras"`
	// Detector is nil when no object detector is set up.
	Detector *DetectorStatus `json:"detector,omitempty"`
}

// DetectorStatus is what the object detector says about itself.
type DetectorStatus struct {
	detect.Info
	Error string `json:"error,omitempty"`
}

// GPUStatus asks the detector, so it can take a moment.
func (n *Node) GPUStatus(ctx context.Context) GPUStatus {
	s := GPUStatus{Status: n.gpu.Status(), All: n.Pool().CameraNames()}
	if n.detector != nil {
		ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		info, err := n.detector.Info(ctx)
		s.Detector = &DetectorStatus{Info: info}
		if err != nil {
			s.Detector.Error = redact.String(err.Error())
		}
	}
	return s
}

// SetGPU chooses the graphics card for all cameras, and for those in own by
// name, where an empty choice follows the one for all. The cards are tried.
// Cameras keep recording; only analysis that moves starts again.
func (n *Node) SetGPU(ctx context.Context, mode string, own map[string]string) error {
	valid := func(m string) error {
		if !hwaccel.ValidMode(m) {
			return bad("The graphics card must be one of %s.", strings.Join(hwaccel.Modes, ", "))
		}
		return nil
	}
	if err := valid(cmp.Or(mode, "none")); err != nil {
		return err
	}
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	cur := n.Pool()
	p, s := *cur, n.saved
	p.Cameras, s.Cameras = maps.Clone(cur.Cameras), maps.Clone(n.saved.Cameras)
	changed := false
	for name, m := range own {
		cam, ok := cur.Cameras[name]
		if !ok {
			return bad("There is no camera %q.", name)
		}
		if err := valid(m); err != nil {
			return err
		}
		if cam.GPU == m {
			continue
		}
		set, ok := s.Cameras[name]
		if !ok {
			set.MaxPending = cam.Buffer.MaxPending
		}
		cam.GPU, set.GPU = m, &m
		if s.Cameras == nil {
			s.Cameras = map[string]config.CameraSetting{}
		}
		p.Cameras[name], s.Cameras[name], changed = cam, set, true
	}
	// The answer matters to the cameras, also when nobody waits for it.
	n.gpu.SetAll(context.WithoutCancel(ctx), mode, gpuChoices(&p))
	if changed {
		p.Version = cur.Version + 1
		if err := n.UpdatePool(&p); err != nil {
			return err
		}
		s.PoolVersion = p.Version
	}
	s.GPU = mode
	return n.save(s)
}
