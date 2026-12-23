package node

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"aerie/internal/config"
	"aerie/internal/discover"
)

// The tag is for cameras that took the login, not for every one that was asked.
func TestONVIFWorksOnlyWithAnAcceptedLogin(t *testing.T) {
	cfg, err := config.Parse([]byte(`node: {id: n}
pool: {cameras: {yard: {url: "rtsp://x/1"}}}
discovery: {onvif: {username: admin, password: secret}}
`))
	if err != nil {
		t.Fatal(err)
	}
	n, err := New(cfg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		err  error
		want bool
	}{
		"moves":         {nil, true},
		"cannot move":   {discover.ErrNoPTZ, true},
		"refused":       {discover.ErrRefused, false},
		"does not talk": {context.DeadlineExceeded, false},
	} {
		n.ptz["yard"] = ptzEntry{"x", time.Now(), &discover.PTZ{}, c.err}
		if got := n.ONVIFWorks(context.Background(), "yard"); got != c.want {
			t.Errorf("%s: ONVIFWorks = %v, want %v", name, got, c.want)
		}
	}
}
