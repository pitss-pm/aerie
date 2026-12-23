package api

import (
	"io"
	"mime"
	"net"
	"net/http"
	"strconv"
	"time"

	"aerie/internal/node"
	"aerie/internal/speech"
)

const (
	talkIdle = 10 * time.Second // a talker who sends nothing has left
	talkMax  = 5 * time.Minute
)

// getTalk tells a page where it may use the microphone.
func (a *nvrAPI) getTalk(w http.ResponseWriter, _ *http.Request) {
	port := 0
	if _, p, err := net.SplitHostPort(a.s.n.Config().API.TLSListen); err == nil {
		port, _ = strconv.Atoi(p)
	}
	writeJSON(w, map[string]any{"https_port": port, "max_seconds": node.MaxVoice / 16000})
}

// postTalk plays a voice message: 16-bit little-endian mono PCM at 8 kHz. The
// content type makes a page of another site ask first, which is refused.
func (a *nvrAPI) postTalk(w http.ResponseWriter, r *http.Request) {
	if !a.secured(w) {
		return
	}
	if t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); t != "application/octet-stream" {
		fail(w, http.StatusUnsupportedMediaType, "Send the sound as application/octet-stream.")
		return
	}
	pcm, err := io.ReadAll(http.MaxBytesReader(w, r.Body, node.MaxVoice))
	if err != nil {
		fail(w, http.StatusRequestEntityTooLarge, "The message is too long.")
		return
	}
	a.settingResult(w, a.s.n.SendVoice(r.Context(), r.PathValue("camera"), pcm))
}

// talk is live talk: binary messages of the same PCM, as it is spoken. The
// upgrader refuses pages of other sites.
func (a *nvrAPI) talk(w http.ResponseWriter, r *http.Request) {
	if !a.secured(w) {
		return
	}
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	say := func(v map[string]any) {
		ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
		ws.WriteJSON(v)
	}
	t, release, err := a.s.n.Talk(r.PathValue("camera"))
	if err != nil {
		say(map[string]any{"error": err.Error()})
		return
	}
	defer release()
	defer t.Close()
	say(map[string]any{"ready": true})
	ws.SetReadLimit(64 << 10)
	end := time.Now().Add(talkMax)
	// No more than can be spoken in that time.
	for left := int(talkMax/time.Second) * 16000; left > 0 && time.Now().Before(end); {
		ws.SetReadDeadline(time.Now().Add(talkIdle))
		_, pcm, err := ws.ReadMessage()
		if err != nil {
			return
		}
		left -= len(pcm)
		sound, err := speech.Encode(pcm, t.MuLaw)
		if err == nil {
			err = t.Write(sound)
		}
		if err != nil {
			say(map[string]any{"error": "The camera stopped taking sound."})
			return
		}
	}
}
