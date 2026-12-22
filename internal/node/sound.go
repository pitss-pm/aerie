package node

import (
	"time"

	"aerie/internal/source"
	"aerie/internal/track"
)

// soundQuiet is how long a camera must be quiet for a sound event to end.
const soundQuiet = 5 * time.Second

// soundState follows one camera's loudness; guarded by Node.soundMu.
type soundState struct {
	level int
	at    time.Time
	event *track.Track // the sound going on, if any
}

// watchSound has a camera's source report how loud it is, when detection asks
// for it.
func (n *Node) watchSound(name string, trigger int, src source.Source) {
	r, ok := src.(*source.RTSP)
	if !ok {
		n.log.Warn("sound detection needs the rtsp source", "camera", name)
		return
	}
	r.OnSound = func(level int) { n.heard(name, trigger, level, time.Now()) }
}

// SoundLevel is how loud a camera with sound detection was a moment ago, or
// false.
func (n *Node) SoundLevel(camera string) (int, bool) {
	n.soundMu.Lock()
	defer n.soundMu.Unlock()
	s := n.sounds[camera]
	if s == nil || time.Since(s.at) > 3*time.Second {
		return 0, false
	}
	return s.level, true
}

// heard starts a "sound" event when the trigger level is reached and ends it
// after a quiet spell.
func (n *Node) heard(camera string, trigger, level int, at time.Time) {
	extras := n.Extras()
	on := extras.EnabledOn() && extras.EventsOn() && extras.CameraOn(camera)
	n.soundMu.Lock()
	defer n.soundMu.Unlock()
	s := n.sounds[camera]
	if s == nil {
		s = &soundState{}
		n.sounds[camera] = s
	}
	s.level, s.at = level, at
	score := float64(level) / 100
	switch {
	case on && level >= trigger && s.event == nil:
		s.event = &track.Track{ID: track.NewID(), Label: "sound", Score: score, TopScore: score, Start: at, Updated: at}
		e := n.events.Start(camera, *s.event)
		go n.soundPicture(camera, e.ID)
	case level >= trigger && s.event != nil:
		s.event.Updated = at
		if score > s.event.TopScore {
			s.event.Score, s.event.TopScore = score, score
			n.events.Update(*s.event)
		}
	case s.event != nil && at.Sub(s.event.Updated) >= soundQuiet:
		n.events.End(*s.event)
		s.event = nil
	}
}

// endSound closes the event of a camera that stops being listened to.
func (n *Node) endSound(camera string) {
	n.soundMu.Lock()
	defer n.soundMu.Unlock()
	if s := n.sounds[camera]; s != nil && s.event != nil {
		n.events.End(*s.event)
	}
	delete(n.sounds, camera)
}

// soundPicture shows what the camera saw when the sound began.
func (n *Node) soundPicture(camera, id string) {
	if f, ok := n.sharpFrame(camera); ok {
		img := imageOf(f)
		jpg := jpegOf(img, img.Bounds())
		n.events.SetPicture(id, jpg, jpg)
	}
}
