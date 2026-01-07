package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSettings(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	parse := func(token string) *Config {
		c, err := Parse([]byte(`node: {id: n, settings_file: ` + file + `}
pool:
  version: 3
  storage: {type: gdrive, gdrive: {client_id: id, client_secret: hush, refresh_token: ` + token + `}}
  cameras: {yard: {url: "rtsp://x/1"}}`))
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	c := parse("first")
	if err := c.LoadSettings(); err != nil || c.Pool.Storage.Type != "gdrive" {
		t.Fatal("without a file:", err)
	}
	st := c.Pool.Storage
	st.Prefix = "new"
	st.DropSecrets(c.FileStorage)
	s := Settings{PoolVersion: 7, Storage: &st, Memory: &MemorySettings{Min: 64 << 20, Max: 1 << 30, MaxPercent: 40, Chunk: 32 << 10},
		Recording: &RecordingSetting{Segment: Duration(20 * time.Second), HotWindow: Duration(time.Minute)}}
	if err := s.Write(file); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(file)
	i, _ := os.Stat(file)
	if strings.Contains(string(b), "first") || strings.Contains(string(b), "hush") || i.Mode().Perm() != 0o600 {
		t.Fatalf("%v %s", i.Mode(), b)
	}
	// The token was renewed in the configuration meanwhile.
	c = parse("second")
	if err := c.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	p := c.Pool
	if p.Version != 7 || p.Storage.Prefix != "new" || p.Storage.GDrive.RefreshToken != "second" || p.Storage.GDrive.ClientSecret != "hush" ||
		c.Memory.Max != 1<<30 || p.Cameras["yard"].Segment.Duration.D() != 20*time.Second || p.Cameras["yard"].Buffer.HotWindow.D() != time.Minute {
		t.Fatalf("%+v", c)
	}
	os.WriteFile(file, []byte("storage: {type: nonsense}"), 0o600)
	c = parse("second")
	if err := c.LoadSettings(); err == nil || c.Pool.Storage.Type != "gdrive" || c.Pool.Version != 3 {
		t.Fatal("broken settings were used:", err)
	}
}
