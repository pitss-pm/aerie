package upload

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"aerie/internal/config"
)

// azureBlob uploads block blobs with a container SAS URL.
type azureBlob struct {
	base   *url.URL
	client *http.Client
}

func newAzure(c config.AzureConfig) (*azureBlob, error) {
	u, err := url.Parse(c.ContainerURL)
	if err != nil {
		// The parse error would quote the SAS token.
		return nil, errBadContainerURL
	}
	return &azureBlob{base: u, client: &http.Client{}}, nil
}

var errBadContainerURL = errors.New("pool.storage.azure.container_url is not a valid URL")

func (a *azureBlob) Name() string { return "azure://" + a.base.Host }

func (a *azureBlob) Put(ctx context.Context, key string, r io.Reader, size int64, meta map[string]string) error {
	target := a.base.Scheme + "://" + a.base.Host + strings.TrimRight(a.base.EscapedPath(), "/") + "/" + escapePath(key) + "?" + a.base.RawQuery
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, target, r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "video/mp2t")
	req.Header.Set("x-ms-blob-type", "BlockBlob")
	for k, v := range meta {
		req.Header.Set("x-ms-meta-"+strings.ToLower(k), v)
	}
	_, err = do(a.client, req, nil)
	return err
}
