package discover

import (
	"slices"
	"testing"
)

func TestAddresses(t *testing.T) {
	if a := Address("rtsp://u:p@192.168.1.5/live"); a != "192.168.1.5:554" {
		t.Error(a)
	}
	if Address("http://192.168.1.5/x") != "" || Address("nonsense") != "" {
		t.Error("took a camera that is not RTSP")
	}
	if u, ok := WithAddress("rtsp://u:p@192.168.1.5:5543/live/0", "192.168.1.9:5543"); !ok || u != "rtsp://u:p@192.168.1.9:5543/live/0" {
		t.Error(u)
	}
}

func TestCandidates(t *testing.T) {
	got := Candidates([]Known{{"a", "rtsp://10.77.3.20:5543/x"}, {"b", "rtsp://10.77.3.21:5543/x"}, {"c", "rtsp://8.8.8.8:554/x"}, {"d", "http://10.1.1.1/"}}, []string{"10.0.0.0/8"})
	if len(got) != 254 || !slices.Contains(got, "10.77.3.1:5543") || !slices.Contains(got, "10.77.3.254:5543") || slices.Contains(got, "10.77.3.255:5543") {
		t.Errorf("%d: a public camera or a huge network was searched", len(got))
	}
}
