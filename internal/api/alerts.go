package api

import (
	"net/http"
	"time"

	"aerie/internal/config"
)

// alertForm is what the settings page shows and sends. The password is only
// ever sent by the page; it is told whether one is stored.
type alertForm struct {
	Email       string  `json:"email"`
	Host        string  `json:"host"`
	Port        int     `json:"port"`
	Username    string  `json:"username"`
	Password    string  `json:"password,omitempty"`
	From        string  `json:"from"`
	CA          string  `json:"ca"`
	After       float64 `json:"after"` // seconds
	HasPassword bool    `json:"has_password,omitempty"`
}

func alertFormOf(a config.AlertConfig) alertForm {
	after := a.WithDefaults().After.D().Seconds()
	port := a.WithDefaults().Port
	return alertForm{Email: a.Email, Host: a.Host, Port: port, Username: a.Username, From: a.From, CA: a.CA,
		After: after, HasPassword: a.Password != ""}
}

func (a *nvrAPI) readAlerts(w http.ResponseWriter, r *http.Request) (config.AlertConfig, bool) {
	var f alertForm
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return config.AlertConfig{}, false
	}
	if !(f.After >= 0 && f.After <= 86400) {
		fail(w, http.StatusBadRequest, "Invalid delay.")
		return config.AlertConfig{}, false
	}
	return config.AlertConfig{Email: f.Email, Host: f.Host, Port: f.Port, Username: f.Username, Password: f.Password,
		From: f.From, CA: f.CA, After: config.Duration(f.After * float64(time.Second))}, true
}

func (a *nvrAPI) putAlerts(w http.ResponseWriter, r *http.Request) {
	if c, ok := a.readAlerts(w, r); ok {
		a.settingResult(w, a.s.n.SetAlerts(c))
	}
}

func (a *nvrAPI) testAlerts(w http.ResponseWriter, r *http.Request) {
	if c, ok := a.readAlerts(w, r); ok {
		a.settingResult(w, a.s.n.TestAlerts(r.Context(), c))
	}
}
