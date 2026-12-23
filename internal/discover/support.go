package discover

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"strings"
)

// SpeaksONVIF tells whether the device at host answers ONVIF. It asks for the
// time, which ONVIF answers without a login.
func SpeaksONVIF(ctx context.Context, host string) bool {
	const ask = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><GetSystemDateAndTime xmlns="http://www.onvif.org/ver10/device/wsdl"/></s:Body></s:Envelope>`
	client := onvifClient()
	for _, port := range onvifPorts {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://"+net.JoinHostPort(host, port)+"/onvif/device_service", strings.NewReader(ask))
		if err != nil {
			return false
		}
		req.Header.Set("Content-Type", "application/soap+xml; charset=utf-8")
		res, err := client.Do(req)
		if err != nil {
			continue
		}
		b, err := io.ReadAll(io.LimitReader(res.Body, 1<<16))
		res.Body.Close()
		if err == nil && res.StatusCode == http.StatusOK && bytes.Contains(b, []byte("GetSystemDateAndTimeResponse")) {
			return true
		}
	}
	return false
}
