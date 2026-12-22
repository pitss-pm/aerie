package archive

import (
	"bytes"
	"context"
	"log/slog"
	"testing"
	"time"

	"aerie/internal/buffer"
	"aerie/internal/config"
)

// RangeNow lists the recording still being written, and Read cuts it at whole
// MPEG-TS packets; Range waits until it is closed.
func TestRangeNowListsTheOpenRecording(t *testing.T) {
	st := buffer.NewStore(func() int64 { return 1 << 30 }, nil)
	ring := st.Ring("yard", config.BufferConfig{HotWindow: config.Duration(time.Hour)}, false)
	base := time.Now().Add(-time.Minute).Truncate(time.Millisecond)

	closed := bytes.Repeat([]byte{0x47}, 188*2)
	open := make([]byte, 188*3+77)
	for i := range open {
		open[i] = byte(i)
	}

	ring.Cut(base, true)
	ring.Write(closed)
	ring.Cut(base.Add(time.Second), true) // closes the first
	ring.Write(open)                      // still open

	a := New(func(string) *buffer.Ring { return ring }, slog.New(slog.DiscardHandler))
	from, to := base.Add(-time.Second), time.Now().Add(time.Second)

	now := a.RangeNow("yard", from, to)
	if len(now) != 2 {
		t.Fatalf("RangeNow: %+v", now)
	}
	if !now[0].Start.Equal(base) || now[0].Size != int64(len(closed)) {
		t.Fatalf("closed recording: %+v", now[0])
	}
	if !now[1].Start.Equal(base.Add(time.Second)) || now[1].Size != int64(len(open)) || !now[1].End.After(now[1].Start) {
		t.Fatalf("open recording: %+v", now[1])
	}

	if old := a.Range("yard", from, to); len(old) != 1 || !old[0].Start.Equal(base) {
		t.Fatalf("Range listed %+v, want only the closed recording", old)
	}

	ctx := context.Background()
	got, err := a.Read(ctx, "yard", base.Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 188*3 || !bytes.Equal(got, open[:188*3]) {
		t.Fatalf("read %d bytes of the open recording, want %d whole packets", len(got), 188*3)
	}
	whole, err := a.Read(ctx, "yard", base)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(whole, closed) {
		t.Fatalf("read %d bytes of the closed recording, want %d", len(whole), len(closed))
	}
}
