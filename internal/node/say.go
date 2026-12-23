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
	address, err := n.speakerURL(camera)
	if err != nil {
		return err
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
	release, err := n.holdSpeaker(camera)
	if err != nil {
		return err
	}
	defer release()
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	fail := func(what string, err error) error {
		n.log.Warn(what, "camera", camera, "err", redact.String(err.Error()))
		return bad("%s.", what)
	}
	muLaw, err := speech.Format(address)
	if err != nil {
		return fail("The camera's sound format could not be read", err)
	}
	sound, err := speech.Synthesize(ctx, "espeak-ng", n.cfg.Node.FFmpegPath, voice, text, muLaw)
	if err != nil {
		return fail("The text could not be turned into speech", err)
	}
	if err := speech.Play(ctx, address, sound, muLaw); err != nil {
		return fail("The camera did not take the sound", err)
	}
	return nil
}

// MaxVoice is the longest voice message, in bytes of 16-bit mono 8 kHz PCM.
const MaxVoice = 60 * 16000

func (n *Node) speakerURL(camera string) (string, error) {
	cam, ok := n.Pool().Cameras[camera]
	if !ok {
		return "", bad("There is no camera %q.", camera)
	}
	if u, err := url.Parse(cam.URL); err != nil || u.Scheme != "rtsp" {
		return "", bad("Speech needs an RTSP camera.")
	}
	return cam.URL, nil
}

// holdSpeaker keeps a camera to one voice at a time.
func (n *Node) holdSpeaker(camera string) (release func(), err error) {
	if _, busy := n.speaking.LoadOrStore(camera, true); busy {
		return nil, bad("This camera is still speaking.")
	}
	return func() { n.speaking.Delete(camera) }, nil
}

// Talk opens a camera's speaker for live talk. Close the talker and call
// release when done.
func (n *Node) Talk(camera string) (t *speech.Talker, release func(), err error) {
	address, err := n.speakerURL(camera)
	if err != nil {
		return nil, nil, err
	}
	release, err = n.holdSpeaker(camera)
	if err != nil {
		return nil, nil, err
	}
	muLaw, err := speech.Format(address)
	if err == nil {
		t, err = speech.Open(address, muLaw)
	}
	if err != nil {
		release()
		n.log.Warn("cannot talk through the camera", "camera", camera, "err", redact.String(err.Error()))
		return nil, nil, bad("The camera did not open its speaker.")
	}
	return t, release, nil
}

// SendVoice plays a recorded message, 16-bit little-endian mono PCM at 8 kHz,
// through a camera's speaker.
func (n *Node) SendVoice(ctx context.Context, camera string, pcm []byte) error {
	address, err := n.speakerURL(camera)
	if err != nil {
		return err
	}
	if len(pcm) < 2 || len(pcm) > MaxVoice {
		return bad("A voice message is up to %d seconds.", MaxVoice/16000)
	}
	release, err := n.holdSpeaker(camera)
	if err != nil {
		return err
	}
	defer release()
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	muLaw, err := speech.Format(address)
	var sound []byte
	if err == nil {
		sound, err = speech.Encode(pcm, muLaw)
	}
	if err == nil {
		err = speech.Play(ctx, address, sound, muLaw)
	}
	if err != nil {
		n.log.Warn("cannot send the voice message", "camera", camera, "err", redact.String(err.Error()))
		return bad("The camera did not take the message.")
	}
	return nil
}
