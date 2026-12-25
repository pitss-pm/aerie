package node

import (
	"context"
	"strings"
	"time"

	"aerie/internal/detect"
	"aerie/internal/hwaccel"
	"aerie/internal/redact"
)

// GPU decides whether ffmpeg uses a graphics card.
func (n *Node) GPU() *hwaccel.GPU { return n.gpu }

// GPUStatus is what does the heavy work on this node.
type GPUStatus struct {
	hwaccel.Status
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
	s := GPUStatus{Status: n.gpu.Status()}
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

// SetGPU chooses the graphics card and tries it. Cameras keep recording;
// their analysis starts again on what is used now.
func (n *Node) SetGPU(ctx context.Context, mode string) error {
	if mode == "" || !hwaccel.ValidMode(mode) {
		return bad("The graphics card must be one of %s.", strings.Join(hwaccel.Modes, ", "))
	}
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	// The answer matters to the cameras, also when nobody waits for it.
	n.gpu.Set(context.WithoutCancel(ctx), mode)
	s := n.saved
	s.GPU = mode
	return n.save(s)
}
