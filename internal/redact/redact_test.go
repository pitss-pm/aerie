package redact

import "testing"

func TestString(t *testing.T) {
	cases := map[string]string{
		"rtsp://admin:p@ss/w#rd@10.0.0.2:554/stream":          "rtsp://*:*@10.0.0.2:554/stream",
		"rtsp://user@cam.local/live":                          "rtsp://*:*@cam.local/live",
		"error opening rtsp://a:b@1.2.3.4/x: timeout":         "error opening rtsp://*:*@1.2.3.4/x: timeout",
		"http://cam/snap.cgi?user=admin&password=hunter2&x=1": "http://cam/snap.cgi?user=*&password=*&x=1",
		"rtsp://10.0.0.2/stream":                              "rtsp://10.0.0.2/stream",
		"rtsp://a:b@h1/x rtsp://c:d@h2/y":                     "rtsp://*:*@h1/x rtsp://*:*@h2/y",
	}
	for in, want := range cases {
		if got := String(in); got != want {
			t.Errorf("String(%q) = %q, want %q", in, got, want)
		}
	}
}
