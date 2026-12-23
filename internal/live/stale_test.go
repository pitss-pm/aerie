package live

import (
	"context"
	"log/slog"
	"testing"
	"testing/synctest"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
)

// A camera that stopped sending must not have its last seconds played again
// to every player that reconnects.
func TestReaderRefusesAStoppedCamera(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ring := buffer.NewStore(func() int64 { return 1 << 20 }, slog.New(slog.DiscardHandler)).Ring("yard", config.BufferConfig{HotWindow: config.Duration(time.Minute)}, false)
		if _, ok := NewReader(context.Background(), ring); ok {
			t.Fatal("a ring with no video was read")
		}
		ring.Cut(time.Now(), true)
		ring.Write([]byte("video"))
		if _, ok := NewReader(context.Background(), ring); !ok {
			t.Fatal("a live camera was refused")
		}
		time.Sleep(StaleAfter + time.Second)
		if _, ok := NewReader(context.Background(), ring); ok {
			t.Fatal("old video was offered as live")
		}
		ring.Write([]byte("video"))
		if _, ok := NewReader(context.Background(), ring); !ok {
			t.Fatal("the camera came back but was refused")
		}
	})
}
