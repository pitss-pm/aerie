package node

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// LoadConfigBytes reads configuration without needing a local file:
//
//   - "-" reads stdin,
//   - an http:// or https:// URL is fetched,
//   - anything else is a path (a read-only mount is enough),
//   - "" falls back to the AERIE_CONFIG environment variable, which holds
//     the YAML itself.
func LoadConfigBytes(ctx context.Context, src string) ([]byte, error) {
	switch {
	case src == "":
		if v := os.Getenv("AERIE_CONFIG"); v != "" {
			return []byte(v), nil
		}
		return nil, errors.New("no configuration: pass -config or set AERIE_CONFIG")
	case src == "-":
		return io.ReadAll(io.LimitReader(os.Stdin, 4<<20))
	case strings.HasPrefix(src, "http://") || strings.HasPrefix(src, "https://"):
		ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, src, nil)
		if err != nil {
			return nil, err
		}
		if tok := os.Getenv("AERIE_CONFIG_TOKEN"); tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("fetch config: %s", resp.Status)
		}
		return io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	default:
		return os.ReadFile(src)
	}
}
