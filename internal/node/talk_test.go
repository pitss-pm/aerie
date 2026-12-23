package node

import (
	"context"
	"strings"
	"testing"
)

// TestSendVoiceRefusesBadInput checks that SendVoice rejects a camera it does
// not know, one that is not RTSP, and empty or too long messages before it
// tries to reach any camera.
func TestSendVoiceRefusesBadInput(t *testing.T) {
	n := sayNode(t)
	tests := []struct {
		name   string
		camera string
		pcm    []byte
		want   string
	}{
		{"unknown camera", "attic", []byte{0, 0}, "There is no camera"},
		{"non-RTSP camera", "web", []byte{0, 0}, "Speech needs an RTSP camera"},
		{"empty message", "yard", nil, "A voice message is up to 60 seconds"},
		{"half a sample", "yard", []byte{1}, "A voice message is up to 60 seconds"},
		{"too long", "yard", make([]byte, MaxVoice+1), "A voice message is up to 60 seconds"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := n.SendVoice(context.Background(), tt.camera, tt.pcm)
			if err == nil {
				t.Fatal("SendVoice accepted it")
			}
			if !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("SendVoice said %q, want it to mention %q", err, tt.want)
			}
		})
	}
}

// TestTalkRefusesBadInput checks that Talk rejects a camera it does not know
// and one that is not RTSP, without holding the speaker.
func TestTalkRefusesBadInput(t *testing.T) {
	n := sayNode(t)
	for _, tt := range []struct{ name, camera, want string }{
		{"unknown camera", "attic", "There is no camera"},
		{"non-RTSP camera", "web", "Speech needs an RTSP camera"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			talk, release, err := n.Talk(tt.camera)
			if err == nil {
				if talk != nil {
					talk.Close()
				}
				if release != nil {
					release()
				}
				t.Fatal("Talk accepted it")
			}
			if !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("Talk said %q, want it to mention %q", err, tt.want)
			}
		})
	}
}

// TestOneVoicePerCamera checks that a camera already speaking refuses both
// another voice message and another live talk, and is free again after the
// first one releases it.
func TestOneVoicePerCamera(t *testing.T) {
	n := sayNode(t)
	release, err := n.holdSpeaker("yard")
	if err != nil {
		t.Fatal(err)
	}

	if err := n.SendVoice(context.Background(), "yard", []byte{0, 0}); err == nil || !strings.Contains(err.Error(), "still speaking") {
		t.Fatalf("SendVoice while the camera is speaking: %v", err)
	}
	if _, _, err := n.Talk("yard"); err == nil || !strings.Contains(err.Error(), "still speaking") {
		t.Fatalf("Talk while the camera is speaking: %v", err)
	}

	// Another camera is independent: the hold is per camera, not global.
	other, err := n.holdSpeaker("web")
	if err != nil {
		t.Fatalf("holding yard blocked web: %v", err)
	}
	other()

	release()
	again, err := n.holdSpeaker("yard")
	if err != nil {
		t.Fatalf("the camera stayed busy after release: %v", err)
	}
	again()
}
