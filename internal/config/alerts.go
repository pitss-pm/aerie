package config

import (
	"crypto/x509"
	"errors"
	"net/mail"
	"strings"
	"time"
)

// AlertConfig says whom to email when something needs a person, and the mail
// server to send it through. An empty Email switches alerts off.
type AlertConfig struct {
	Email    string `yaml:"email,omitempty"` // the administrator
	Host     string `yaml:"host,omitempty"`
	Port     int    `yaml:"port,omitempty"` // 465 is TLS, others use STARTTLS; 0 = 465
	Username string `yaml:"username,omitempty"`
	Password string `yaml:"password,omitempty"`
	From     string `yaml:"from,omitempty"` // defaults to Username
	// CA is the certificate (PEM) of a mail server that signs its own.
	CA string `yaml:"ca,omitempty"`
	// After is how long uploads must fail before an email; 0 = 5 minutes.
	After Duration `yaml:"after,omitempty"`
}

// Enabled tells whether emails are sent.
func (a AlertConfig) Enabled() bool { return a.Email != "" }

// WithDefaults fills in what is not set.
func (a AlertConfig) WithDefaults() AlertConfig {
	if a.Port == 0 {
		a.Port = 465
	}
	if a.From == "" {
		a.From = a.Username
	}
	if a.After == 0 {
		a.After = Duration(5 * time.Minute)
	}
	return a
}

// SameLogin tells whether a and b sign in to the same server as the same user,
// so that a password entered for one may be sent for the other.
func (a AlertConfig) SameLogin(b AlertConfig) bool {
	x, y := a.WithDefaults(), b.WithDefaults()
	return x.Host == y.Host && x.Port == y.Port && x.Username == y.Username && x.CA == y.CA
}

// Validate checks settings that switch alerts on.
func (a AlertConfig) Validate() error {
	if !a.Enabled() {
		return nil
	}
	a = a.WithDefaults()
	if _, err := mail.ParseAddress(a.Email); err != nil {
		return errors.New("alerts.email is not an email address")
	}
	if _, err := mail.ParseAddress(a.From); err != nil {
		return errors.New("alerts.from (or alerts.username) must be an email address")
	}
	switch {
	case a.Host == "" || strings.ContainsAny(a.Host, " /\r\n"):
		return errors.New("alerts.host must be the name or address of a mail server")
	case a.Port < 1 || a.Port > 65535:
		return errors.New("alerts.port must be 1 to 65535")
	case a.After.D() < time.Minute || a.After.D() > 24*time.Hour:
		return errors.New("alerts.after must be 1 minute to 24 hours")
	case a.CA != "" && !x509.NewCertPool().AppendCertsFromPEM([]byte(a.CA)):
		return errors.New("alerts.ca is not a PEM certificate")
	}
	return nil
}
