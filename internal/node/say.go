package node

import (
	"context"
	"net/url"
	"os/exec"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"aerie/internal/redact"
	"aerie/internal/speech"
)

// CanSpeak tells whether this node can turn text into sound.
func (n *Node) CanSpeak() bool {
	_, err := exec.LookPath("espeak-ng")
	return err == nil && n.hasFFmpeg
}

// Say speaks text through a camera's speaker, and returns when it has been
// sent. A camera says one thing at a time.
func (n *Node) Say(ctx context.Context, camera, text, voice string) error {
	cam, ok := n.Pool().Cameras[camera]
	if !ok {
		return bad("There is no camera %q.", camera)
	}
	if u, err := url.Parse(cam.URL); err != nil || u.Scheme != "rtsp" {
		return bad("Speech needs an RTSP camera.")
	}
	text = strings.TrimSpace(text)
	if text == "" || utf8.RuneCountInString(text) > speech.MaxText {
		return bad("Enter up to %d characters to say.", speech.MaxText)
	}
	if voice == "" {
		voice = speech.Voices[0]
	}
	if !slices.Contains(speech.Voices, voice) {
		return bad("Unknown voice.")
	}
	if !n.CanSpeak() {
		return bad("Speech needs espeak-ng and ffmpeg on this node.")
	}
	if _, busy := n.speaking.LoadOrStore(camera, true); busy {
		return bad("This camera is still speaking.")
	}
	defer n.speaking.Delete(camera)
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	fail := func(what string, err error) error {
		n.log.Warn(what, "camera", camera, "err", redact.String(err.Error()))
		return bad("%s.", what)
	}
	muLaw, err := speech.Format(cam.URL)
	if err != nil {
		return fail("The camera's sound format could not be read", err)
	}
	sound, err := speech.Synthesize(ctx, "espeak-ng", n.cfg.Node.FFmpegPath, voice, text, muLaw)
	if err != nil {
		return fail("The text could not be turned into speech", err)
	}
	if err := speech.Play(ctx, cam.URL, sound, muLaw); err != nil {
		return fail("The camera did not take the sound", err)
	}
	return nil
}
