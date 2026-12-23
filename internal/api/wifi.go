package api

import (
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"sync"
	"time"

	"aerie/internal/netinfo"
)

// wifi is how the API reaches the machine's network; tests replace it.
var wifi = struct {
	info func() netinfo.Info
	run  netinfo.Runner
	mu   sync.Mutex // one change at a time
}{info: netinfo.Read, run: netinfo.NMCLI}

// wifiAllowed refuses where changing the network could lock people out, or
// where anyone who reaches the port could do it.
func (a *nvrAPI) wifiAllowed(w http.ResponseWriter) bool {
	if a.s.token == "" {
		fail(w, http.StatusForbidden, "set api.token to allow choosing Wi-Fi")
		return false
	}
	if i := wifi.info(); !i.LAN || !i.WiFiCard {
		fail(w, http.StatusConflict, "Wi-Fi can be chosen only while a network cable is connected")
		return false
	}
	return true
}

func (a *nvrAPI) getWiFi(w http.ResponseWriter, r *http.Request) {
	if !a.wifiAllowed(w) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	list, err := netinfo.Scan(ctx, wifi.run)
	if err != nil {
		fail(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, map[string]any{"networks": list})
}

func (a *nvrAPI) postWiFi(w http.ResponseWriter, r *http.Request) {
	if !a.wifiAllowed(w) {
		return
	}
	// Another site's form cannot send JSON without the browser asking first.
	if kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); kind != "application/json" {
		fail(w, http.StatusUnsupportedMediaType, "send JSON")
		return
	}
	var body struct{ SSID, Password string }
	if json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body) != nil {
		fail(w, http.StatusBadRequest, "Invalid request")
		return
	}
	if err := netinfo.Check(body.SSID, body.Password); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	wifi.mu.Lock()
	defer wifi.mu.Unlock()
	// Closing the page must not leave the change half done.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 45*time.Second)
	defer cancel()
	if err := netinfo.Connect(ctx, wifi.run, body.SSID, body.Password); err != nil {
		fail(w, http.StatusBadGateway, err.Error())
		return
	}
	a.log.Info("joined Wi-Fi network", "ssid", body.SSID)
	writeJSON(w, map[string]bool{"success": true})
}
