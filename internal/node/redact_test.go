package node

import (
	"strings"
	"testing"

	"aerie/internal/config"
)

func TestRedactedPoolMasksDriveSecrets(t *testing.T) {
	o := config.OAuthDrive{ClientID: "id", ClientSecret: "SECRET1", RefreshToken: "SECRET2"}
	n := &Node{pool: &config.PoolConfig{Storage: config.StorageConfig{
		GDrive: o, OneDrive: o, Dropbox: o,
		WebDAV: config.WebDAVConfig{URL: "https://u:SECRET3@dav.example.com/x", Password: "SECRET4"},
		Azure:  config.AzureConfig{ContainerURL: "https://a.blob.core.windows.net/c?sv=1&se=SECRET5&sig=SECRET6"},
	}}}
	b, err := n.RedactedPool().Marshal()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "SECRET") {
		t.Fatalf("secret in redacted pool:\n%s", b)
	}
	if n.pool.Storage.GDrive.RefreshToken != "SECRET2" {
		t.Fatal("redaction changed the live pool")
	}
}
