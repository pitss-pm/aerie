package alert

import (
	"strings"
	"testing"
	"time"
)

func TestWatcherOutageDelay(t *testing.T) {
	w := &Watcher{Node: "node-a"}
	start := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	const after = 5 * time.Minute
	s := State{FailingSince: start, LastUpload: start.Add(-time.Minute), LastError: "storage: 503 unavailable"}

	if m := w.Next(start.Add(after-time.Second), after, s); m != nil {
		t.Fatalf("email sent before the delay: %+v", m)
	}
	m := w.Next(start.Add(after), after, s)
	if m == nil {
		t.Fatal("no email when the delay elapsed")
	}
	if m.Subject != "Aerie on node-a: uploads are failing" {
		t.Fatalf("subject = %q", m.Subject)
	}
	for _, want := range []string{"node-a", "has not been able to upload since", "503 unavailable", "Do not restart Aerie"} {
		if !strings.Contains(m.Body, want) {
			t.Errorf("body does not mention %q:\n%s", want, m.Body)
		}
	}
	m.Sent()

	if again := w.Next(start.Add(after+time.Minute), after, s); again != nil {
		t.Fatalf("a second email was sent for the same outage: %+v", again)
	}
}

func TestWatcherInvalidGrantHint(t *testing.T) {
	w := &Watcher{Node: "node-a"}
	start := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	s := State{FailingSince: start, LastError: "oauth: invalid_grant"}
	m := w.Next(start.Add(time.Minute), time.Minute, s)
	if m == nil {
		t.Fatal("no email")
	}
	if !strings.Contains(m.Body, "invalid_grant") || !strings.Contains(m.Body, "Google Drive") {
		t.Fatalf("missing sign-in hint:\n%s", m.Body)
	}
}

func TestWatcherDailyReminder(t *testing.T) {
	w := &Watcher{Node: "node-b"}
	start := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	const after = 5 * time.Minute
	s := State{FailingSince: start, LastError: "upload failed"}

	first := w.Next(start.Add(after), after, s)
	if first == nil {
		t.Fatal("no first outage email")
	}
	first.Sent()

	if m := w.Next(start.Add(after+24*time.Hour-time.Second), after, s); m != nil {
		t.Fatalf("reminder sent before a day: %+v", m)
	}
	reminder := w.Next(start.Add(after+24*time.Hour), after, s)
	if reminder == nil {
		t.Fatal("no daily reminder")
	}
	if reminder.Subject != "Aerie on node-b: uploads are failing" {
		t.Fatalf("subject = %q", reminder.Subject)
	}
	reminder.Sent()

	if m := w.Next(start.Add(after+24*time.Hour+time.Minute), after, s); m != nil {
		t.Fatalf("reminder repeated too soon: %+v", m)
	}
}

func TestWatcherRecovery(t *testing.T) {
	w := &Watcher{Node: "node-c"}
	start := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	const after = 5 * time.Minute
	failing := State{FailingSince: start, LastError: "offline"}

	m := w.Next(start.Add(after), after, failing)
	if m == nil {
		t.Fatal("no outage email")
	}
	m.Sent()

	working := State{FailingSince: time.Time{}, LastUpload: start.Add(after + time.Minute)}
	back := w.Next(start.Add(after+2*time.Minute), after, working)
	if back == nil {
		t.Fatal("no recovery email")
	}
	if back.Subject != "Aerie on node-c: uploads are working again" {
		t.Fatalf("subject = %q", back.Subject)
	}
	if !strings.Contains(back.Body, "node-c is uploading again") {
		t.Fatalf("body = %q", back.Body)
	}
	back.Sent()

	if again := w.Next(start.Add(after+3*time.Minute), after, working); again != nil {
		t.Fatalf("recovery email repeated: %+v", again)
	}

	// A later outage is a new outage and waits for the delay again.
	later := State{FailingSince: start.Add(3 * time.Hour), LastError: "offline"}
	if m := w.Next(start.Add(3*time.Hour+after-time.Second), after, later); m != nil {
		t.Fatalf("email sent before delay on a later outage: %+v", m)
	}
	if m := w.Next(start.Add(3*time.Hour+after), after, later); m == nil {
		t.Fatal("no email for a later outage")
	}

	// An outage that recovers before its alert was sent produces no recovery mail.
	w2 := &Watcher{Node: "node-d"}
	short := State{FailingSince: start}
	if m := w2.Next(start.Add(after-time.Second), after, short); m != nil {
		t.Fatalf("short outage sent: %+v", m)
	}
	if m := w2.Next(start.Add(after+time.Minute), after, State{LastUpload: start.Add(after + 30*time.Second)}); m != nil {
		t.Fatalf("recovery sent without an earlier alert: %+v", m)
	}
}

func TestWatcherLostVideo(t *testing.T) {
	w := &Watcher{Node: "node-e"}
	start := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	const after = 5 * time.Minute

	s := State{Lost: 3, LastError: "buffer full"}
	m := w.Next(start, after, s)
	if m == nil {
		t.Fatal("no email for lost video")
	}
	if m.Subject != "Aerie on node-e: video is being lost" {
		t.Fatalf("subject = %q", m.Subject)
	}
	for _, want := range []string{"node-e", "dropped 3 recording(s)", "buffer full"} {
		if !strings.Contains(m.Body, want) {
			t.Errorf("body does not mention %q:\n%s", want, m.Body)
		}
	}
	m.Sent()

	if again := w.Next(start.Add(30*time.Minute), after, s); again != nil {
		t.Fatalf("lost video repeated without new losses: %+v", again)
	}

	more := State{Lost: 5, LastError: "buffer full"}
	if early := w.Next(start.Add(30*time.Minute), after, more); early != nil {
		t.Fatalf("lost video reported before an hour: %+v", early)
	}
	second := w.Next(start.Add(time.Hour), after, more)
	if second == nil {
		t.Fatal("no email after another hour with new losses")
	}
	if !strings.Contains(second.Body, "dropped 2 recording(s)") {
		t.Fatalf("body should count only the new losses:\n%s", second.Body)
	}
	second.Sent()

	if again := w.Next(start.Add(2*time.Hour), after, more); again != nil {
		t.Fatalf("lost video repeated with no new losses: %+v", again)
	}
}

func TestWatcherFailedSendStaysDue(t *testing.T) {
	start := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	const after = 5 * time.Minute

	t.Run("outage", func(t *testing.T) {
		w := &Watcher{Node: "n"}
		s := State{FailingSince: start, LastError: "down"}
		first := w.Next(start.Add(after), after, s)
		if first == nil {
			t.Fatal("no outage email")
		}
		again := w.Next(start.Add(after+30*time.Second), after, s)
		if again == nil || again.Subject != first.Subject || again.Body != first.Body {
			t.Fatalf("a failed send was not due again: %+v", again)
		}
		again.Sent()
		if done := w.Next(start.Add(after+time.Minute), after, s); done != nil {
			t.Fatalf("sent email stayed due: %+v", done)
		}
	})

	t.Run("daily reminder", func(t *testing.T) {
		w := &Watcher{Node: "n"}
		s := State{FailingSince: start, LastError: "down"}
		first := w.Next(start.Add(after), after, s)
		if first == nil {
			t.Fatal("no first outage email")
		}
		first.Sent()

		due := start.Add(after + 24*time.Hour)
		reminder := w.Next(due, after, s)
		if reminder == nil {
			t.Fatal("no daily reminder")
		}
		again := w.Next(due.Add(30*time.Second), after, s)
		if again == nil || again.Subject != reminder.Subject {
			t.Fatalf("a failed reminder send was not due again: %+v", again)
		}
		again.Sent()
		if done := w.Next(due.Add(time.Minute), after, s); done != nil {
			t.Fatalf("sent reminder stayed due: %+v", done)
		}
	})

	t.Run("recovery", func(t *testing.T) {
		w := &Watcher{Node: "n"}
		s := State{FailingSince: start, LastError: "down"}
		m := w.Next(start.Add(after), after, s)
		if m == nil {
			t.Fatal("no outage email")
		}
		m.Sent()

		working := State{FailingSince: time.Time{}, LastUpload: start.Add(after + time.Minute)}
		first := w.Next(start.Add(after+2*time.Minute), after, working)
		if first == nil {
			t.Fatal("no recovery email")
		}
		again := w.Next(start.Add(after+3*time.Minute), after, working)
		if again == nil || again.Subject != first.Subject {
			t.Fatalf("a failed recovery send was not due again: %+v", again)
		}
		again.Sent()
		if done := w.Next(start.Add(after+4*time.Minute), after, working); done != nil {
			t.Fatalf("sent recovery stayed due: %+v", done)
		}
	})

	t.Run("lost video", func(t *testing.T) {
		w := &Watcher{Node: "n"}
		s := State{Lost: 2}
		first := w.Next(start, after, s)
		if first == nil {
			t.Fatal("no lost video email")
		}
		again := w.Next(start.Add(30*time.Second), after, s)
		if again == nil || again.Subject != first.Subject {
			t.Fatalf("a failed lost video send was not due again: %+v", again)
		}
		again.Sent()
		if done := w.Next(start.Add(time.Minute), after, s); done != nil {
			t.Fatalf("sent lost video email stayed due: %+v", done)
		}
	})
}
