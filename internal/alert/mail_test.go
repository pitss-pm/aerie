package alert

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"mime"
	"net"
	"net/mail"
	"strings"
	"sync"
	"testing"
	"time"

	"aerie/internal/config"
)

type smtpSession struct {
	commands []string
	auth     string
	from     string
	to       string
	data     []byte
}

// fakeSMTP is a tiny plaintext SMTP server on 127.0.0.1 for one message.
type fakeSMTP struct {
	port int
	ln   net.Listener
	done chan struct{}
	once sync.Once

	mu      sync.Mutex
	session smtpSession
	err     error
}

func startFakeSMTP(t *testing.T) *fakeSMTP {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeSMTP{port: ln.Addr().(*net.TCPAddr).Port, ln: ln, done: make(chan struct{})}
	go f.serve()
	t.Cleanup(func() {
		ln.Close()
		select {
		case <-f.done:
		case <-time.After(5 * time.Second):
			t.Error("fake SMTP server did not stop")
		}
	})
	return f
}

func (f *fakeSMTP) finish(s *smtpSession, err error) {
	f.once.Do(func() {
		f.mu.Lock()
		if s != nil {
			f.session = *s
		}
		f.err = err
		f.mu.Unlock()
		close(f.done)
	})
}

func (f *fakeSMTP) serve() {
	conn, err := f.ln.Accept()
	if err != nil {
		f.finish(nil, err)
		return
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(10 * time.Second))
	r := bufio.NewReader(conn)
	w := bufio.NewWriter(conn)
	reply := func(s string) error {
		if _, err := w.WriteString(s + "\r\n"); err != nil {
			return err
		}
		return w.Flush()
	}

	var s smtpSession
	var data bytes.Buffer
	inData := false
	if err := reply("220 localhost ESMTP fake"); err != nil {
		f.finish(nil, err)
		return
	}
	for {
		raw, err := r.ReadString('\n')
		if err != nil {
			if err == io.EOF {
				f.finish(&s, nil)
			} else {
				f.finish(&s, err)
			}
			return
		}
		line := strings.TrimSuffix(strings.TrimSuffix(raw, "\n"), "\r")
		if inData {
			if line == "." {
				s.data = append([]byte(nil), data.Bytes()...)
				inData = false
				if err := reply("250 2.0.0 queued"); err != nil {
					f.finish(&s, err)
					return
				}
				continue
			}
			if strings.HasPrefix(line, ".") {
				raw = raw[1:] // remove SMTP dot-stuffing
			}
			data.WriteString(raw)
			continue
		}
		s.commands = append(s.commands, line)
		switch {
		case strings.HasPrefix(line, "EHLO"):
			// Two lines so the client sees AUTH as an extension, and no STARTTLS.
			err = reply("250-localhost\r\n250 AUTH PLAIN")
		case strings.HasPrefix(line, "HELO"):
			err = reply("250 localhost")
		case strings.HasPrefix(line, "AUTH PLAIN "):
			s.auth = strings.TrimPrefix(line, "AUTH PLAIN ")
			err = reply("235 2.7.0 authenticated")
		case strings.HasPrefix(line, "MAIL FROM:"):
			s.from = angleAddress(line)
			err = reply("250 2.1.0 ok")
		case strings.HasPrefix(line, "RCPT TO:"):
			s.to = angleAddress(line)
			err = reply("250 2.1.5 ok")
		case line == "DATA":
			if err = reply("354 end with <CR><LF>.<CR><LF>"); err == nil {
				inData = true
			}
		case line == "QUIT":
			_ = reply("221 2.0.0 bye")
			f.finish(&s, nil)
			return
		default:
			err = reply("500 unrecognized command")
		}
		if err != nil {
			f.finish(&s, err)
			return
		}
	}
}

func angleAddress(line string) string {
	if i := strings.IndexByte(line, '<'); i >= 0 {
		if j := strings.IndexByte(line[i+1:], '>'); j >= 0 {
			return line[i+1 : i+1+j]
		}
	}
	return strings.TrimSpace(line[strings.IndexByte(line, ':')+1:])
}

func (f *fakeSMTP) wait(t *testing.T) smtpSession {
	t.Helper()
	select {
	case <-f.done:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for the fake SMTP server")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		t.Fatalf("fake SMTP server: %v", f.err)
	}
	return f.session
}

func TestSendPlainSMTP(t *testing.T) {
	srv := startFakeSMTP(t)
	c := config.AlertConfig{
		Email:    "admin@example.com",
		Host:     "127.0.0.1",
		Port:     srv.port, // not 465: the connection starts plain, no TLS here
		Username: "aerie@example.com",
		Password: "mail-password",
		From:     "Aerie <aerie@example.com>",
		After:    config.Duration(time.Minute),
	}
	subject := "Aerie on nöde: uploads are failing"
	body := "first line\nsecond line\n"
	if err := Send(context.Background(), c, subject, body); err != nil {
		t.Fatalf("Send: %v", err)
	}
	ses := srv.wait(t)

	if ses.from != "aerie@example.com" || ses.to != "admin@example.com" {
		t.Fatalf("envelope from=%q to=%q", ses.from, ses.to)
	}
	wantAuth := base64.StdEncoding.EncodeToString([]byte("\x00aerie@example.com\x00mail-password"))
	if ses.auth != wantAuth {
		t.Fatalf("auth = %q, want %q", ses.auth, wantAuth)
	}
	for _, cmd := range ses.commands {
		if strings.HasPrefix(strings.ToUpper(cmd), "STARTTLS") {
			t.Fatalf("STARTTLS was used on a server that did not advertise it: %v", ses.commands)
		}
	}

	msg, err := mail.ReadMessage(bytes.NewReader(ses.data))
	if err != nil {
		t.Fatalf("sent message does not parse: %v\n%s", err, ses.data)
	}
	from, err := mail.ParseAddress(msg.Header.Get("From"))
	if err != nil || from.Address != "aerie@example.com" || from.Name != "Aerie" {
		t.Fatalf("From header %q: %+v, %v", msg.Header.Get("From"), from, err)
	}
	to, err := mail.ParseAddress(msg.Header.Get("To"))
	if err != nil || to.Address != "admin@example.com" {
		t.Fatalf("To header %q: %+v, %v", msg.Header.Get("To"), to, err)
	}
	rawSubject := msg.Header.Get("Subject")
	if rawSubject == subject {
		t.Fatalf("a non-ASCII subject was not encoded: %q", rawSubject)
	}
	decodedSubject, err := new(mime.WordDecoder).DecodeHeader(rawSubject)
	if err != nil || decodedSubject != subject {
		t.Fatalf("Subject %q decoded to %q, %v; want %q", rawSubject, decodedSubject, err, subject)
	}
	if _, err := mail.ParseDate(msg.Header.Get("Date")); err != nil {
		t.Fatalf("Date header %q: %v", msg.Header.Get("Date"), err)
	}
	if id := msg.Header.Get("Message-ID"); !strings.HasPrefix(id, "<") || !strings.HasSuffix(id, "@example.com>") || !strings.Contains(id, ".aerie@") {
		t.Fatalf("Message-ID = %q", id)
	}
	if got := msg.Header.Get("MIME-Version"); got != "1.0" {
		t.Fatalf("MIME-Version = %q", got)
	}
	if got := msg.Header.Get("Content-Type"); got != "text/plain; charset=utf-8" {
		t.Fatalf("Content-Type = %q", got)
	}
	if got := msg.Header.Get("Content-Transfer-Encoding"); got != "8bit" {
		t.Fatalf("Content-Transfer-Encoding = %q", got)
	}
	gotBody, err := io.ReadAll(msg.Body)
	if err != nil {
		t.Fatal(err)
	}
	if string(gotBody) != "first line\r\nsecond line\r\n" {
		t.Fatalf("body = %q", gotBody)
	}
}

func TestSendSubjectCannotInjectHeaders(t *testing.T) {
	srv := startFakeSMTP(t)
	c := config.AlertConfig{
		Email: "admin@example.com",
		Host:  "127.0.0.1",
		Port:  srv.port,
		From:  "aerie@example.com",
	}
	subject := "Uploads failing\r\nBcc: attacker@example.com\r\nX-Injected: yes"
	if err := Send(context.Background(), c, subject, "body\n"); err != nil {
		t.Fatalf("Send: %v", err)
	}
	ses := srv.wait(t)
	head, _, ok := strings.Cut(string(ses.data), "\r\n\r\n")
	if !ok {
		t.Fatalf("message has no header separator:\n%s", ses.data)
	}
	msg, err := mail.ReadMessage(strings.NewReader(head + "\r\n\r\n"))
	if err != nil {
		t.Fatalf("message does not parse: %v\n%s", err, head)
	}
	for _, h := range []string{"Bcc", "X-Injected"} {
		if v := msg.Header.Get(h); v != "" {
			t.Errorf("subject injected header %s: %q\n%s", h, v, head)
		}
	}
	for _, bad := range []string{"\r\nBcc:", "\nBcc:", "\r\nX-Injected:", "\nX-Injected:"} {
		if strings.Contains(head, bad) {
			t.Errorf("subject injected %q into headers:\n%s", bad, head)
		}
	}
	rawSubject := msg.Header.Get("Subject")
	if strings.ContainsAny(rawSubject, "\r\n") {
		t.Fatalf("Subject header contains a line break: %q", rawSubject)
	}
	decoded, err := new(mime.WordDecoder).DecodeHeader(rawSubject)
	if err != nil {
		t.Fatalf("decode Subject %q: %v", rawSubject, err)
	}
	if strings.ContainsAny(decoded, "\r\n") {
		t.Fatalf("decoded subject contains a line break: %q", decoded)
	}
	for _, want := range []string{"Uploads failing", "Bcc: attacker@example.com", "X-Injected: yes"} {
		if !strings.Contains(decoded, want) {
			t.Errorf("subject lost %q: %q", want, decoded)
		}
	}
}
