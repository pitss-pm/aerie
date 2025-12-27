package upload

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"aerie/internal/config"
)

const testKey = "home/cam/2026/12/20/13/a.ts"

var testCreds = config.OAuthDrive{ClientID: "id", ClientSecret: "cs", RefreshToken: "rt"}

func put(t *testing.T, s Sink, key string) error {
	t.Helper()
	return s.Put(context.Background(), key, strings.NewReader("video"), 5, map[string]string{"Camera": "cam"})
}

// fake records requests; handle may answer them, else the reply is 200 {}.
type fake struct {
	*httptest.Server
	mu   sync.Mutex
	log  []string
	body map[string]string
}

func newFake(t *testing.T, handle func(w http.ResponseWriter, r *http.Request, body string) bool) *fake {
	f := &fake{body: map[string]string{}}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		defer f.mu.Unlock()
		line := r.Method + " " + r.URL.Path
		f.log = append(f.log, line)
		f.body[line] = string(b)
		if r.URL.Path == "/token" {
			io.WriteString(w, `{"access_token":"at","expires_in":3600}`)
			return
		}
		if handle == nil || !handle(w, r, string(b)) {
			io.WriteString(w, `{}`)
		}
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fake) count(line string) (n int) {
	for _, l := range f.log {
		if l == line {
			n++
		}
	}
	return n
}

func TestOneDrive(t *testing.T) {
	f := newFake(t, nil)
	s := newOneDrive(testCreds)
	s.api, s.auth.url = f.URL, f.URL+"/token"
	for range 2 {
		if err := put(t, s, testKey); err != nil {
			t.Fatal(err)
		}
	}
	line := "PUT /me/drive/root:/" + testKey + ":/content"
	if f.count(line) != 2 || f.body[line] != "video" || f.count("POST /token") != 1 {
		t.Fatalf("requests: %q", f.log)
	}
}

func TestDropbox(t *testing.T) {
	var arg, auth string
	f := newFake(t, func(_ http.ResponseWriter, r *http.Request, _ string) bool {
		arg, auth = r.Header.Get("Dropbox-API-Arg"), r.Header.Get("Authorization")
		return false
	})
	s := newDropbox(testCreds)
	s.api, s.auth.url = f.URL, f.URL+"/token"
	if err := put(t, s, "café/a.ts"); err != nil {
		t.Fatal(err)
	}
	var got struct{ Path string }
	if err := json.Unmarshal([]byte(arg), &got); err != nil || got.Path != "/café/a.ts" || auth != "Bearer at" {
		t.Fatalf("arg %q auth %q err %v", arg, auth, err)
	}
	if !strings.Contains(arg, `caf\u00e9`) {
		t.Fatalf("header is not ASCII: %q", arg)
	}
}

func TestRejectedTokenIsRefreshed(t *testing.T) {
	calls := 0
	f := newFake(t, func(w http.ResponseWriter, _ *http.Request, _ string) bool {
		calls++
		if calls == 1 {
			w.WriteHeader(http.StatusUnauthorized)
			return true
		}
		return false
	})
	s := newDropbox(testCreds)
	s.api, s.auth.url = f.URL, f.URL+"/token"
	if err := put(t, s, testKey); err == nil {
		t.Fatal("want an error")
	}
	if err := put(t, s, testKey); err != nil {
		t.Fatal(err)
	}
	if n := f.count("POST /token"); n != 2 {
		t.Fatalf("token requests: %d", n)
	}
}

func TestGDriveCreatesFoldersOnce(t *testing.T) {
	var base string
	folders := 0
	f := newFake(t, func(w http.ResponseWriter, r *http.Request, _ string) bool {
		switch r.Method + " " + r.URL.Path {
		case "POST /drive/v3/files":
			folders++
			io.WriteString(w, `{"id":"f`+strconv.Itoa(folders)+`"}`)
		case "POST /upload/drive/v3/files":
			w.Header().Set("Location", base+"/session")
		default:
			return false
		}
		return true
	})
	base = f.URL
	s := newGDrive(testCreds)
	s.api, s.auth.url = f.URL, f.URL+"/token"
	for range 2 {
		if err := put(t, s, testKey); err != nil {
			t.Fatal(err)
		}
	}
	if folders != 6 || f.count("PUT /session") != 2 || f.body["PUT /session"] != "video" {
		t.Fatalf("folders %d, requests %q", folders, f.log)
	}
	if meta := f.body["POST /upload/drive/v3/files"]; !strings.Contains(meta, `"parents":["f6"]`) {
		t.Fatalf("metadata: %s", meta)
	}
}

func TestWebDAV(t *testing.T) {
	f := newFake(t, func(w http.ResponseWriter, r *http.Request, _ string) bool {
		if u, p, _ := r.BasicAuth(); u != "u" || p != "p" {
			w.WriteHeader(http.StatusUnauthorized)
			return true
		}
		if r.Method == "MKCOL" && r.URL.Path == "/dav/home/" {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return true
		}
		return false
	})
	s, err := newWebDAV(config.WebDAVConfig{URL: f.URL + "/dav/", Username: "u", Password: "p"})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := put(t, s, testKey); err != nil {
			t.Fatal(err)
		}
	}
	if f.count("MKCOL /dav/home/cam/") != 1 || f.count("PUT /dav/"+testKey) != 2 {
		t.Fatalf("requests: %q", f.log)
	}
}

func TestAzureKeepsSASOutOfErrors(t *testing.T) {
	var query, blobType string
	f := newFake(t, func(w http.ResponseWriter, r *http.Request, _ string) bool {
		query, blobType = r.URL.RawQuery, r.Header.Get("x-ms-blob-type")
		return false
	})
	s, err := newAzure(config.AzureConfig{ContainerURL: f.URL + "/cams?sv=1&sig=SECRET"})
	if err != nil {
		t.Fatal(err)
	}
	if err := put(t, s, testKey); err != nil {
		t.Fatal(err)
	}
	if f.count("PUT /cams/"+testKey) != 1 || query != "sv=1&sig=SECRET" || blobType != "BlockBlob" {
		t.Fatalf("requests %q query %q type %q", f.log, query, blobType)
	}
	f.Close()
	if err := put(t, s, testKey); err == nil || strings.Contains(err.Error(), "SECRET") {
		t.Fatalf("error: %v", err)
	}
}
