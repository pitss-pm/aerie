package upload

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"aerie/internal/config"
)

// tokenSource turns a refresh token into access tokens, in memory only.
type tokenSource struct {
	url    string
	client *http.Client

	mu      sync.Mutex
	cfg     config.OAuthDrive
	access  string
	expires time.Time
}

func (t *tokenSource) token(ctx context.Context) (string, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.access != "" && time.Now().Before(t.expires) {
		return t.access, nil
	}
	form := url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {t.cfg.RefreshToken},
		"client_id":     {t.cfg.ClientID},
	}
	if t.cfg.ClientSecret != "" {
		form.Set("client_secret", t.cfg.ClientSecret)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.url, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	var out struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int    `json:"expires_in"`
	}
	if _, err := do(t.client, req, &out); err != nil {
		return "", fmt.Errorf("refresh access token: %w", err)
	}
	if out.AccessToken == "" {
		return "", fmt.Errorf("refresh access token: empty response")
	}
	if out.RefreshToken != "" {
		t.cfg.RefreshToken = out.RefreshToken
	}
	t.access = out.AccessToken
	// Renew a minute early.
	t.expires = time.Now().Add(time.Duration(out.ExpiresIn)*time.Second - time.Minute)
	return t.access, nil
}

// invalidate forgets an access token the service rejected.
func (t *tokenSource) invalidate(token string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.access == token {
		t.access = ""
	}
}

// send authorizes and performs req.
func (t *tokenSource) send(req *http.Request, out any) (http.Header, error) {
	tok, err := t.token(req.Context())
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+tok)
	h, err := do(t.client, req, out)
	if statusOf(err) == http.StatusUnauthorized {
		t.invalidate(tok)
	}
	return h, err
}

// open performs an authorized GET and returns the body.
func (t *tokenSource) open(req *http.Request) (io.ReadCloser, error) {
	tok, err := t.token(req.Context())
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+tok)
	resp, err := t.client.Do(req)
	if err != nil {
		if ue, ok := err.(*url.Error); ok {
			err = fmt.Errorf("%s %s: %w", req.Method, req.URL.Host, ue.Err)
		}
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		defer resp.Body.Close()
		if resp.StatusCode == http.StatusUnauthorized {
			t.invalidate(tok)
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return nil, &statusError{req.Method, req.URL.Host, resp.StatusCode, strings.TrimSpace(string(b))}
	}
	return resp.Body, nil
}

type statusError struct {
	method, host string
	code         int
	body         string
}

func (e *statusError) Error() string {
	return fmt.Sprintf("%s %s: %d %s %s", e.method, e.host, e.code, http.StatusText(e.code), e.body)
}

func statusOf(err error) int {
	if e, ok := err.(*statusError); ok {
		return e.code
	}
	return 0
}

// do performs req, turns non-2xx answers into errors and decodes JSON into
// out when it is not nil. Error texts never include the request path or
// query, which may carry credentials.
func do(c *http.Client, req *http.Request, out any) (http.Header, error) {
	resp, err := c.Do(req)
	if err != nil {
		if ue, ok := err.(*url.Error); ok {
			err = fmt.Errorf("%s %s: %w", req.Method, req.URL.Host, ue.Err)
		}
		return nil, err
	}
	defer resp.Body.Close()
	body := io.LimitReader(resp.Body, 8<<20)
	if resp.StatusCode/100 != 2 {
		b, _ := io.ReadAll(io.LimitReader(body, 300))
		return nil, &statusError{req.Method, req.URL.Host, resp.StatusCode, strings.TrimSpace(string(b))}
	}
	if out != nil {
		if err := json.NewDecoder(body).Decode(out); err != nil {
			return nil, fmt.Errorf("%s %s: %w", req.Method, req.URL.Host, err)
		}
	}
	io.Copy(io.Discard, body)
	return resp.Header, nil
}
