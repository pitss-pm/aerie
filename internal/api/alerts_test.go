package api

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/node"
)

func alertTestNode(t *testing.T, yamlText string) (*node.Node, http.Handler) {
	t.Helper()
	cfg, err := config.Parse([]byte(yamlText))
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.DiscardHandler)
	n, err := node.New(cfg, log)
	if err != nil {
		t.Fatal(err)
	}
	s := New(n)
	s.EnableAerie(log)
	return n, s.Handler()
}

func alertTestRequest(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer s3cret")
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func alertTestStatus(t *testing.T, rec *httptest.ResponseRecorder, code int, what string) {
	t.Helper()
	if rec.Code != code {
		t.Fatalf("%s: status %d, want %d: %s", what, rec.Code, code, rec.Body.String())
	}
}

func alertTestJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func alertTestFields() map[string]any {
	return map[string]any{
		"email":    "admin@example.com",
		"host":     "smtp.example.com",
		"port":     465,
		"username": "aerie@example.com",
		"password": "mail-secret",
		"from":     "Aerie <aerie@example.com>",
		"ca":       "",
		"after":    300,
	}
}

type alertsShown struct {
	Email       string  `json:"email"`
	Host        string  `json:"host"`
	Port        int     `json:"port"`
	Username    string  `json:"username"`
	From        string  `json:"from"`
	CA          string  `json:"ca"`
	After       float64 `json:"after"`
	HasPassword bool    `json:"has_password"`
}

func alertTestGet(t *testing.T, h http.Handler) (alertsShown, string) {
	t.Helper()
	rec := alertTestRequest(t, h, "GET", "/api/aerie/settings", "")
	alertTestStatus(t, rec, http.StatusOK, "get settings")
	var body struct {
		Alerts alertsShown `json:"alerts"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body.Alerts, rec.Body.String()
}

func alertTestPut(t *testing.T, h http.Handler, m map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	return alertTestRequest(t, h, "PUT", "/api/aerie/settings/alerts", alertTestJSON(t, m))
}

func alertTestCertPEM(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "mail.example.com"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func TestAlertSettingsAPI(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "settings.yml")
	n, h := alertTestNode(t, "node: {id: n, settings_file: "+file+"}\napi: {token: s3cret}\n")

	// PUT saves and GET shows the settings, but never the password.
	rec := alertTestPut(t, h, alertTestFields())
	alertTestStatus(t, rec, http.StatusOK, "put alerts")
	got := n.Alerts()
	if got.Email != "admin@example.com" || got.Host != "smtp.example.com" || got.Port != 465 ||
		got.Username != "aerie@example.com" || got.Password != "mail-secret" ||
		got.From != "Aerie <aerie@example.com>" || got.After.D() != 5*time.Minute {
		t.Fatalf("alerts after put: %+v", got)
	}
	shown, raw := alertTestGet(t, h)
	if shown.Email != "admin@example.com" || shown.Host != "smtp.example.com" || shown.Port != 465 ||
		shown.Username != "aerie@example.com" || shown.From != "Aerie <aerie@example.com>" ||
		shown.CA != "" || shown.After != 300 || !shown.HasPassword {
		t.Fatalf("alerts shown: %+v", shown)
	}
	if strings.Contains(raw, `"password"`) || strings.Contains(raw, "mail-secret") {
		t.Fatalf("GET settings returned the password:\n%s", raw)
	}
	if fi, err := os.Stat(file); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("settings file mode: %v %v", fi, err)
	}
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Alerts == nil || saved.Alerts.Password != "mail-secret" || saved.Alerts.Email != "admin@example.com" {
		t.Fatalf("saved alerts: %+v", saved.Alerts)
	}

	// Saving again with an empty password keeps the stored one.
	keep := alertTestFields()
	keep["password"] = ""
	keep["email"] = "ops@example.com"
	keep["from"] = "Ops <ops@example.com>"
	keep["after"] = 600
	rec = alertTestPut(t, h, keep)
	alertTestStatus(t, rec, http.StatusOK, "put alerts keeping password")
	got = n.Alerts()
	if got.Password != "mail-secret" || got.Email != "ops@example.com" ||
		got.From != "Ops <ops@example.com>" || got.After.D() != 10*time.Minute {
		t.Fatalf("alerts after keeping password: %+v", got)
	}
	shown, raw = alertTestGet(t, h)
	if !shown.HasPassword || shown.Email != "ops@example.com" || shown.After != 600 {
		t.Fatalf("shown after keeping password: %+v", shown)
	}
	if strings.Contains(raw, `"password"`) || strings.Contains(raw, "mail-secret") {
		t.Fatalf("GET settings returned the kept password:\n%s", raw)
	}

	// Changing the server without a new password is refused and changes nothing.
	cert := alertTestCertPEM(t)
	before := n.Alerts()
	changes := []struct {
		name string
		set  func(map[string]any)
	}{
		{"host", func(m map[string]any) { m["host"] = "other.example.com" }},
		{"port", func(m map[string]any) { m["port"] = 587 }},
		{"username", func(m map[string]any) { m["username"] = "other@example.com" }},
		{"ca", func(m map[string]any) { m["ca"] = cert }},
	}
	for _, tc := range changes {
		m := alertTestFields()
		m["password"] = ""
		m["email"] = "ops@example.com"
		m["from"] = "Ops <ops@example.com>"
		m["after"] = 600
		tc.set(m)
		rec := alertTestPut(t, h, m)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("changing %s without password: status %d: %s", tc.name, rec.Code, rec.Body.String())
		} else if !strings.Contains(rec.Body.String(), "Enter the mail password again") {
			t.Errorf("changing %s without password: message %s", tc.name, rec.Body.String())
		}
		if n.Alerts() != before {
			t.Fatalf("refused change of %s changed alerts to %+v", tc.name, n.Alerts())
		}
	}

	// With a new password the change is accepted and the new password is kept.
	moved := alertTestFields()
	moved["email"] = "ops@example.com"
	moved["from"] = "ops@example.com"
	moved["after"] = 600
	moved["host"] = "smtp2.example.com"
	moved["port"] = 587
	moved["username"] = "aerie2@example.com"
	moved["password"] = "new-secret"
	rec = alertTestPut(t, h, moved)
	alertTestStatus(t, rec, http.StatusOK, "put alerts on a new server")
	got = n.Alerts()
	if got.Host != "smtp2.example.com" || got.Port != 587 || got.Username != "aerie2@example.com" || got.Password != "new-secret" {
		t.Fatalf("alerts after server change: %+v", got)
	}
	shown, raw = alertTestGet(t, h)
	if !shown.HasPassword || shown.Host != "smtp2.example.com" || shown.Port != 587 {
		t.Fatalf("shown after server change: %+v", shown)
	}
	if strings.Contains(raw, `"password"`) || strings.Contains(raw, "new-secret") {
		t.Fatalf("GET settings returned the new password:\n%s", raw)
	}
	saved, err = config.ReadSettings(file)
	if err != nil || saved.Alerts == nil || saved.Alerts.Password != "new-secret" {
		t.Fatalf("saved alerts after server change: %+v, %v", saved.Alerts, err)
	}

	// Bad input is refused and leaves the settings unchanged.
	current := n.Alerts()
	baseBad := func() map[string]any {
		return map[string]any{
			"email":    current.Email,
			"host":     current.Host,
			"port":     current.Port,
			"username": current.Username,
			"password": "",
			"from":     current.From,
			"ca":       current.CA,
			"after":    current.After.D().Seconds(),
		}
	}
	bad := []struct {
		name string
		set  func(map[string]any)
	}{
		{"admin email", func(m map[string]any) { m["email"] = "not-an-email" }},
		{"host with space", func(m map[string]any) { m["host"] = "smtp example.com" }},
		{"empty host", func(m map[string]any) { m["host"] = "" }},
		{"port too high", func(m map[string]any) { m["port"] = 70000 }},
		{"port negative", func(m map[string]any) { m["port"] = -1 }},
		{"from and username", func(m map[string]any) { m["from"] = ""; m["username"] = "not-an-email" }},
		{"from", func(m map[string]any) { m["from"] = "not-an-email" }},
		{"after under a minute", func(m map[string]any) { m["after"] = 30 }},
		{"after negative", func(m map[string]any) { m["after"] = -1 }},
		{"after over a day", func(m map[string]any) { m["after"] = 86401 }},
		{"invalid ca", func(m map[string]any) { m["ca"] = "not a pem certificate" }},
		{"unknown field", func(m map[string]any) { m["bogus"] = true }},
	}
	for _, tc := range bad {
		m := baseBad()
		tc.set(m)
		rec := alertTestPut(t, h, m)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"message"`) {
			t.Errorf("bad %s: status %d, body %s", tc.name, rec.Code, rec.Body.String())
		}
		if n.Alerts() != current {
			t.Fatalf("bad %s changed alerts to %+v", tc.name, n.Alerts())
		}
	}
	rec = alertTestRequest(t, h, "PUT", "/api/aerie/settings/alerts", "{")
	if rec.Code != http.StatusBadRequest {
		t.Errorf("malformed JSON: status %d: %s", rec.Code, rec.Body.String())
	}
	if n.Alerts() != current {
		t.Fatalf("malformed JSON changed alerts to %+v", n.Alerts())
	}

	// The test endpoint refuses an empty admin address without opening a connection.
	off := baseBad()
	off["email"] = ""
	rec = alertTestRequest(t, h, "POST", "/api/aerie/settings/alerts/test", alertTestJSON(t, off))
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "Enter the admin email address first.") {
		t.Fatalf("test alerts with no admin email: %d %s", rec.Code, rec.Body.String())
	}
}

// A port left out means 465. Showing 465 and saving it back must not look like
// a changed server and demand the password again.
func TestAlertDefaultPortCanBeSaved(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	_, h := alertTestNode(t, "node: {id: n, settings_file: "+file+"}\napi: {token: s3cret}\n")

	m := alertTestFields()
	delete(m, "port")
	rec := alertTestPut(t, h, m)
	alertTestStatus(t, rec, http.StatusOK, "put alerts without port")
	shown, _ := alertTestGet(t, h)
	if shown.Port != 465 {
		t.Fatalf("port shown = %d, want 465", shown.Port)
	}

	same := alertTestFields()
	same["port"] = shown.Port
	same["password"] = ""
	rec = alertTestPut(t, h, same)
	alertTestStatus(t, rec, http.StatusOK, "save shown default port")
	shown, _ = alertTestGet(t, h)
	if !shown.HasPassword {
		t.Fatal("the password was lost when saving the default port")
	}
}

// A configuration file may leave the port out; it defaults to 465 too, and
// changing an unrelated setting with an empty password must work.
func TestAlertConfigDefaultPortCanBeSaved(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	yamlText := "node: {id: n, settings_file: " + file + "}\napi: {token: s3cret}\n" +
		"alerts:\n  email: admin@example.com\n  host: mail.example.com\n  username: aerie@example.com\n  password: config-mail-password\n"
	n, h := alertTestNode(t, yamlText)
	shown, _ := alertTestGet(t, h)
	if shown.Port != 465 {
		t.Fatalf("port shown = %d, want 465", shown.Port)
	}
	m := alertTestFields()
	m["email"] = "ops@example.com"
	m["host"] = "mail.example.com"
	m["port"] = shown.Port
	m["username"] = "aerie@example.com"
	m["from"] = "aerie@example.com"
	m["password"] = ""
	m["ca"] = ""
	m["after"] = 600
	rec := alertTestPut(t, h, m)
	alertTestStatus(t, rec, http.StatusOK, "save alerts from config with default port")
	if got := n.Alerts(); got.Password != "config-mail-password" || got.Email != "ops@example.com" {
		t.Fatalf("alerts after save: %+v", got)
	}
}

// When the user changes the server they enter the password again, even if it
// happens to equal the old one: it belongs to the new server, not to the
// configuration file's old one. A later rotation in the configuration file
// must therefore not replace it.
func TestAlertPasswordForNewServerIsSaved(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "settings.yml")
	yamlWith := func(password string) string {
		return fmt.Sprintf(`node: {id: n, settings_file: %s}
api: {token: s3cret}
alerts:
  email: admin@example.com
  host: mail.example.com
  port: 465
  username: aerie@example.com
  password: %s
`, file, password)
	}
	_, h := alertTestNode(t, yamlWith("old-config-password"))

	m := alertTestFields()
	m["email"] = "admin@example.com"
	m["host"] = "mail.example.com"
	m["port"] = 587
	m["username"] = "aerie@example.com"
	m["from"] = "aerie@example.com"
	m["password"] = "old-config-password"
	m["ca"] = ""
	m["after"] = 300
	rec := alertTestPut(t, h, m)
	alertTestStatus(t, rec, http.StatusOK, "put alerts on a new port")

	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Alerts == nil || saved.Alerts.Port != 587 {
		t.Fatalf("saved alerts: %+v", saved.Alerts)
	}
	if saved.Alerts.Password != "old-config-password" {
		t.Fatalf("the password entered for the new server was not saved: %+v", saved.Alerts)
	}

	// Rotating the password for the configuration file's mail server must not
	// change the password stored for the settings page's server on port 587.
	n, _ := alertTestNode(t, yamlWith("new-config-password"))
	if got := n.Alerts(); got.Port != 587 || got.Password != "old-config-password" {
		t.Fatalf("alerts after config password rotation: %+v", got)
	}
}

// A saved password that was left out is only filled back in for the same
// server, port and CA it was entered for.
func TestAlertConfigPasswordNotRestoredForDifferentPort(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "settings.yml")
	yamlText := "node: {id: n, settings_file: " + file + "}\napi: {token: s3cret}\n" +
		"alerts:\n  email: admin@example.com\n  host: mail.example.com\n  port: 465\n  username: aerie@example.com\n  password: config-password\n"
	if err := (config.Settings{Alerts: &config.AlertConfig{
		Email: "admin@example.com", Host: "mail.example.com", Port: 587, Username: "aerie@example.com",
		From: "aerie@example.com", After: config.Duration(5 * time.Minute),
	}}).Write(file); err != nil {
		t.Fatal(err)
	}
	n, _ := alertTestNode(t, yamlText)
	if got := n.Alerts(); got.Port != 587 || got.Password != "" {
		t.Fatalf("the config password was restored for a different port: %+v", got)
	}
}

func alertConfigYAML(file, password string) string {
	return fmt.Sprintf(`node: {id: n, settings_file: %s}
api: {token: s3cret}
alerts:
  email: admin@example.com
  host: mail.example.com
  port: 465
  username: aerie@example.com
  password: %s
  from: aerie@example.com
  after: 5m
`, file, password)
}

// The password in the configuration file is used but not copied into the
// settings file; the settings survive a reload, and a renewed password in the
// configuration file is picked up.
func TestAlertPasswordFromConfigFile(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "settings.yml")
	const configPassword = "config-mail-password"
	n, h := alertTestNode(t, alertConfigYAML(file, configPassword))

	if got := n.Alerts(); got.Password != configPassword || got.Email != "admin@example.com" {
		t.Fatalf("alerts from config: %+v", got)
	}
	shown, raw := alertTestGet(t, h)
	if !shown.HasPassword || shown.Email != "admin@example.com" || shown.Port != 465 || shown.After != 300 {
		t.Fatalf("shown from config: %+v", shown)
	}
	if strings.Contains(raw, `"password"`) || strings.Contains(raw, configPassword) {
		t.Fatalf("GET settings returned the config password:\n%s", raw)
	}

	// Change settings that do not touch the server, leaving the password empty.
	keep := alertTestFields()
	keep["email"] = "changed@example.com"
	keep["host"] = "mail.example.com"
	keep["port"] = 465
	keep["username"] = "aerie@example.com"
	keep["from"] = "Aerie <aerie@example.com>"
	keep["password"] = ""
	keep["after"] = 900
	rec := alertTestPut(t, h, keep)
	alertTestStatus(t, rec, http.StatusOK, "put alerts with config password")
	got := n.Alerts()
	if got.Password != configPassword || got.Email != "changed@example.com" ||
		got.From != "Aerie <aerie@example.com>" || got.After.D() != 15*time.Minute {
		t.Fatalf("alerts after put: %+v", got)
	}

	written, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(written), configPassword) {
		t.Fatalf("the config password was copied into the settings file:\n%s", written)
	}
	saved, err := config.ReadSettings(file)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Alerts == nil || saved.Alerts.Password != "" || saved.Alerts.Email != "changed@example.com" ||
		saved.Alerts.After.D() != 15*time.Minute || saved.Alerts.Host != "mail.example.com" {
		t.Fatalf("settings file alerts: %+v", saved.Alerts)
	}

	// A reload keeps the changed settings and fills the password from the config.
	n2, h2 := alertTestNode(t, alertConfigYAML(file, configPassword))
	got = n2.Alerts()
	if got.Password != configPassword || got.Email != "changed@example.com" ||
		got.From != "Aerie <aerie@example.com>" || got.After.D() != 15*time.Minute ||
		got.Host != "mail.example.com" || got.Username != "aerie@example.com" {
		t.Fatalf("alerts after reload: %+v", got)
	}
	shown, raw = alertTestGet(t, h2)
	if !shown.HasPassword || shown.Email != "changed@example.com" || shown.After != 900 {
		t.Fatalf("shown after reload: %+v", shown)
	}
	if strings.Contains(raw, `"password"`) || strings.Contains(raw, configPassword) {
		t.Fatalf("GET settings after reload returned the password:\n%s", raw)
	}

	// Renewing the password in the configuration file still works, since the
	// settings file left it out.
	const rotated = "rotated-mail-password"
	n3, _ := alertTestNode(t, alertConfigYAML(file, rotated))
	if got := n3.Alerts(); got.Password != rotated || got.Email != "changed@example.com" {
		t.Fatalf("alerts after rotation: %+v", got)
	}
	written, err = os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(written), rotated) || strings.Contains(string(written), configPassword) {
		t.Fatalf("a config password reached the settings file:\n%s", written)
	}
}
