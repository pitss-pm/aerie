package config

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestValidUploadRate(t *testing.T) {
	for _, ok := range []ByteSize{0, MinUploadRate, 2 << 20} {
		if err := ValidUploadRate(ok); err != nil {
			t.Errorf("%d rejected: %v", ok, err)
		}
	}
	for _, bad := range []ByteSize{-1, 1, MinUploadRate - 1} {
		if err := ValidUploadRate(bad); err == nil {
			t.Errorf("%d accepted", bad)
		}
	}
}

func TestPoolValidatesUploadRate(t *testing.T) {
	if _, err := Parse([]byte("node: {id: n}\npool: {storage: {type: discard, max_upload_rate: 1KiB}}")); err == nil ||
		!strings.Contains(err.Error(), "max_upload_rate") {
		t.Fatalf("a rate below the minimum: %v", err)
	}
	if _, err := Parse([]byte("node: {id: n}\npool: {storage: {type: discard, max_upload_rate: 64KiB}}")); err != nil {
		t.Fatal(err)
	}
}

// What the settings page saved wins over the same values in the configuration
// file, also when the saved file carries a storage block of its own.
func TestSavedUploadLimitsOverrideTheFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.yml")
	cfg, err := Parse([]byte(`node: {id: n, settings_file: ` + file + `}
pool: {storage: {type: discard, max_upload_rate: 1MiB, concurrency: 2}}`))
	if err != nil {
		t.Fatal(err)
	}
	if got := cfg.Pool.Storage; got.MaxUploadRate != 1<<20 || got.Concurrency != 2 {
		t.Fatalf("the file's limits: %+v", got)
	}
	saved := Settings{
		Storage: &StorageConfig{Type: "discard", MaxUploadRate: 1 << 20, Concurrency: 1},
		Limits:  &LimitSetting{MaxRate: 3 << 20, Concurrency: 8},
	}
	if err := saved.Write(file); err != nil {
		t.Fatal(err)
	}
	if err := cfg.LoadSettings(); err != nil {
		t.Fatal(err)
	}
	if got := cfg.Pool.Storage; got.MaxUploadRate != 3<<20 || got.Concurrency != 8 {
		t.Fatalf("the saved limits did not win: %+v", got)
	}
}
