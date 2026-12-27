// Package alert emails the administrator when something needs a person.
package alert

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"time"

	"aerie/internal/config"
)

// timeout bounds one delivery to the mail server.
const timeout = 30 * time.Second

// Send sends one plain text email to the administrator. A password is never
// sent over a connection that is not encrypted.
func Send(ctx context.Context, c config.AlertConfig, subject, body string) error {
	c = c.WithDefaults()
	from, err := mail.ParseAddress(c.From)
	if err != nil {
		return fmt.Errorf("from address: %w", err)
	}
	to, err := mail.ParseAddress(c.Email)
	if err != nil {
		return fmt.Errorf("admin address: %w", err)
	}
	tc := &tls.Config{ServerName: c.Host, MinVersion: tls.VersionTLS12}
	if c.CA != "" {
		pool, err := x509.SystemCertPool()
		if err != nil {
			pool = x509.NewCertPool()
		}
		pool.AppendCertsFromPEM([]byte(c.CA))
		tc.RootCAs = pool
	}

	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(c.Host, strconv.Itoa(c.Port)))
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	conn.SetDeadline(deadline)
	if c.Port == 465 {
		conn = tls.Client(conn, tc)
	}
	s, err := smtp.NewClient(conn, c.Host)
	if err != nil {
		return err
	}
	defer s.Close()
	if ok, _ := s.Extension("STARTTLS"); ok && c.Port != 465 {
		if err := s.StartTLS(tc); err != nil {
			return err
		}
	}
	if c.Username != "" {
		// PlainAuth refuses a connection that is not encrypted, except to
		// this machine itself.
		if err := s.Auth(smtp.PlainAuth("", c.Username, c.Password, c.Host)); err != nil {
			return err
		}
	}
	if err := s.Mail(from.Address); err != nil {
		return err
	}
	if err := s.Rcpt(to.Address); err != nil {
		return err
	}
	w, err := s.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(message(from, to, subject, body, time.Now())); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return s.Quit()
}

// message builds the email. The subject is encoded, so it cannot add headers.
func message(from, to *mail.Address, subject, body string, now time.Time) []byte {
	_, domain, _ := strings.Cut(from.Address, "@")
	body = strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\n", "\r\n")
	return []byte("From: " + from.String() + "\r\n" +
		"To: " + to.String() + "\r\n" +
		"Subject: " + mime.QEncoding.Encode("utf-8", strings.Join(strings.Fields(subject), " ")) + "\r\n" +
		"Date: " + now.Format(time.RFC1123Z) + "\r\n" +
		"Message-ID: <" + strconv.FormatInt(now.UnixNano(), 36) + ".aerie@" + domain + ">\r\n" +
		"MIME-Version: 1.0\r\n" +
		"Content-Type: text/plain; charset=utf-8\r\n" +
		"Content-Transfer-Encoding: 8bit\r\n\r\n" + body)
}
