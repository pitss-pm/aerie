package node

import (
	"context"
	"time"

	"aerie/internal/track"
)

// powerEvery is how often the power source is looked at.
const powerEvery = 2 * time.Second

// batteryState is the battery as last reported: by SetBattery on Android, by
// the system elsewhere. known is false on machines without one.
func (n *Node) batteryState() (level int, charging, known bool) {
	n.batteryMu.Lock()
	bat := n.battery
	n.batteryMu.Unlock()
	if bat.known {
		return bat.level, bat.charging, true
	}
	b, ok := n.sys.Battery()
	return b.Level, b.Charging, ok
}

// PausedOnBattery tells whether detection is paused because this device runs
// on its battery and the setting asks for that.
func (n *Node) PausedOnBattery() bool {
	if !n.Extras().PauseOnBatteryOn() {
		return false
	}
	_, charging, known := n.batteryState()
	return known && !charging
}

// detectionRuns tells whether anything is detected on this node now.
func (n *Node) detectionRuns() bool { return n.Extras().EnabledOn() && !n.PausedOnBattery() }

// watchPower pauses and resumes detection as the charger comes and goes.
func (n *Node) watchPower(ctx context.Context) {
	t := time.NewTicker(powerEvery)
	defer t.Stop()
	for {
		n.applyPower()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// applyPower acts on a change of PausedOnBattery: cameras reconnect with or
// without analysis, and what was being followed ends.
func (n *Node) applyPower() {
	n.powerMu.Lock()
	defer n.powerMu.Unlock()
	paused := n.PausedOnBattery()
	if paused == n.paused {
		return
	}
	n.paused = paused
	why := "back on external power, detection resumes"
	if paused {
		why = "on battery, detection pauses"
	}
	n.log.Info(why)
	n.restartCameras(why)
	if paused {
		n.endTracks(time.Now())
	}
}

// endTracks ends everything being followed, so that no event stays open while
// nothing is looked at.
func (n *Node) endTracks(at time.Time) {
	n.trackMu.Lock()
	var followed []string
	for camera, tr := range n.trackers {
		if len(tr.Tracks()) > 0 {
			followed = append(followed, camera)
		}
	}
	n.trackMu.Unlock()
	for _, camera := range followed {
		// A track ends after going unseen for this many pictures.
		for range track.DefaultConfig().MaxDisappeared + 1 {
			n.follow(camera, at, nil, 0, 0, nil)
		}
	}
}
