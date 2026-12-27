package alert

import (
	"fmt"
	"strings"
	"time"
)

const (
	// remind is how often an outage that goes on is mentioned again.
	remind = 24 * time.Hour
	// lostEvery is the least time between emails about lost video.
	lostEvery = time.Hour
)

// State is what the watcher looks at.
type State struct {
	FailingSince time.Time // zero while uploads work
	LastUpload   time.Time
	LastError    string
	Lost         int64 // recordings evicted before upload, since the start
}

// Message is an email that is due.
type Message struct {
	Subject, Body string
	// Sent records that it was delivered. Until then it stays due.
	Sent func()
}

// Watcher decides which emails are due, so that one outage is one email, a
// daily reminder and one "working again". Not safe for concurrent use.
type Watcher struct {
	Node string

	alerted  time.Time // the latest outage email, zero when there is no outage
	lost     int64     // lost recordings already reported
	lostSent time.Time
}

// Next returns the email that is due now, or nil.
func (w *Watcher) Next(now time.Time, after time.Duration, s State) *Message {
	switch {
	case s.Lost > w.lost && now.Sub(w.lostSent) >= lostEvery:
		lost := s.Lost
		body := fmt.Sprintf("Node %s ran out of memory before it could upload, and dropped %d recording(s).\n"+
			"They cannot be recovered.\n", w.Node, lost-w.lost)
		if s.LastError != "" {
			body += "\nLatest upload error:\n" + s.LastError + "\n"
		}
		return &Message{"Aerie on " + w.Node + ": video is being lost", body, func() { w.lost, w.lostSent = lost, now }}

	case !s.FailingSince.IsZero():
		if now.Sub(s.FailingSince) < after || !w.alerted.IsZero() && now.Sub(w.alerted) < remind {
			return nil
		}
		body := fmt.Sprintf("Node %s has not been able to upload since %s.\n\nError:\n%s\n\n"+
			"Video waits in memory and the oldest is dropped when memory is full.\n"+
			"Do not restart Aerie: that loses everything not yet uploaded.\n",
			w.Node, s.FailingSince.Format(time.RFC1123), s.LastError)
		if strings.Contains(s.LastError, "invalid_grant") {
			body += "\nThe sign-in to the storage has expired or was revoked. Sign in again and save the\n" +
				"new token in Settings > Storage. For Google Drive, a token lasts only 7 days while\n" +
				"the OAuth app is in Testing: publish it in Google Cloud.\n"
		}
		return &Message{"Aerie on " + w.Node + ": uploads are failing", body, func() { w.alerted = now }}

	case !w.alerted.IsZero() && s.LastUpload.After(w.alerted):
		return &Message{"Aerie on " + w.Node + ": uploads are working again",
			fmt.Sprintf("Node %s is uploading again.\n", w.Node), func() { w.alerted = time.Time{} }}
	}
	return nil
}
