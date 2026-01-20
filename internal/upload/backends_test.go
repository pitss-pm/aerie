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
	"time"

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

func TestGDriveLibrary(t *testing.T) {
	var query, deleted string
	f := newFake(t, func(w http.ResponseWriter, r *http.Request, _ string) bool {
		switch r.Method + " " + r.URL.Path {
		case "GET /drive/v3/files":
			query = r.URL.Query().Get("q")
			if r.URL.Query().Get("pageToken") == "" {
				io.WriteString(w, `{"nextPageToken":"p2","files":[{"id":"a","size":"5","appProperties":{"Camera":"cam","Start":"2026-12-20T13:00:00Z","End":"2026-12-20T13:00:10Z"}},{"id":"foreign","size":"9"}]}`)
			} else {
				io.WriteString(w, `{"files":[{"id":"b","size":"6","appProperties":{"Camera":"cam","Start":"2026-12-20T12:00:00.5Z","End":"2026-12-20T12:00:10Z"}}]}`)
			}
		case "GET /drive/v3/files/a":
			if r.URL.Query().Get("alt") != "media" || r.Header.Get("Authorization") != "Bearer at" {
				t.Errorf("download request %s", r.URL)
			}
			io.WriteString(w, "video")
		case "DELETE /drive/v3/files/a":
			deleted = "a"
			w.WriteHeader(http.StatusNoContent)
		case "DELETE /drive/v3/files/gone":
			w.WriteHeader(http.StatusNotFound)
		case "GET /drive/v3/about":
			io.WriteString(w, `{"storageQuota":{"limit":"100","usage":"40"}}`)
		default:
			return false
		}
		return true
	})
	var lib Library = func() Library { s := newGDrive(testCreds); s.api, s.auth.url = f.URL, f.URL+"/token"; return s }()
	ctx := context.Background()
	var got []Object
	if err := lib.List(ctx, time.Time{}, func(o []Object) error { got = append(got, o...); return nil }); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Ref != "a" || got[1].Ref != "b" || got[0].Size != 5 || got[0].End.Sub(got[0].Start) != 10*time.Second {
		t.Fatalf("%+v", got)
	}
	if query != "mimeType = 'video/mp2t' and trashed = false" {
		t.Fatalf("query for everything: %q", query)
	}
	lib.List(ctx, time.Date(2026, 12, 20, 13, 0, 0, 0, time.UTC), func([]Object) error { return nil })
	if !strings.HasSuffix(query, " and createdTime > '2026-12-20T13:00:00Z'") {
		t.Fatalf("query for news: %q", query)
	}
	body, err := lib.Open(ctx, "a")
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := io.ReadAll(body); string(b) != "video" {
		t.Fatalf("body %q", b)
	}
	if err := lib.Delete(ctx, "a"); err != nil || deleted != "a" {
		t.Fatal(err, deleted)
	}
	if err := lib.Delete(ctx, "gone"); err != nil {
		t.Fatal("already deleted files are fine:", err)
	}
	if err := lib.Delete(ctx, ""); err == nil {
		t.Fatal("deleted an empty id")
	}
	if total, used, err := lib.Quota(ctx); total != 100 || used != 40 || err != nil {
		t.Fatal(total, used, err)
	}
}

func TestParseKey(t *testing.T) {
	at := time.Date(2026, 12, 20, 13, 4, 5, 678e6, time.UTC)
	cam, start, ok := ParseKey("home/x", Key("home/x/", "front", "n_1", at, 7))
	if !ok || cam != "front" || !start.Equal(at) {
		t.Fatal(cam, start, ok)
	}
	for _, k := range []string{"front/2026/12/20/13/20261220T130405.678Z_n_7.ts", "home/x/front/photo.jpg",
		"home/x/front/2026/12/20/13/holiday.ts", "home/x/front/2026/12/21/13/20261220T130405.678Z_n_7.ts"} {
		if _, _, ok := ParseKey("home/x", k); ok {
			t.Errorf("accepted %s", k)
		}
	}
}

func TestGDriveSettings(t *testing.T) {
	var base, stored string
	created, updated := 0, 0
	f := newFake(t, func(w http.ResponseWriter, r *http.Request, body string) bool {
		switch r.Method + " " + r.URL.Path {
		case "GET /drive/v3/files":
			if created == 0 {
				io.WriteString(w, `{"files":[]}`)
			} else {
				io.WriteString(w, `{"files":[{"id":"s"}]}`)
			}
		case "POST /upload/drive/v3/files":
			created++
			if !strings.Contains(body, `"AerieKind":"settings"`) {
				t.Errorf("metadata %s", body)
			}
			w.Header().Set("Location", base+"/session")
		case "PUT /session":
			stored = body
			return false
		case "PATCH /upload/drive/v3/files/s":
			updated++
			stored = body
			return false
		case "GET /drive/v3/files/s":
			io.WriteString(w, stored)
		default:
			return false
		}
		return true
	})
	base = f.URL
	s := newGDrive(testCreds)
	s.api, s.auth.url = f.URL, f.URL+"/token"
	ctx := context.Background()
	if b, err := s.LoadSettings(ctx); b != nil || err != nil {
		t.Fatal(string(b), err)
	}
	for _, v := range []string{"one", "two"} {
		if err := s.SaveSettings(ctx, []byte(v)); err != nil {
			t.Fatal(err)
		}
		if b, err := s.LoadSettings(ctx); string(b) != v || err != nil {
			t.Fatal(string(b), err)
		}
	}
	if created != 1 || updated != 1 {
		t.Fatalf("%d created, %d updated", created, updated)
	}
}

func TestKeyMotion(t *testing.T) {
	start := time.Date(2026, 12, 20, 13, 0, 0, 0, time.UTC)
	for _, node := range []string{"n", "my_m5"} {
		k := Key("p", "yard", node, start, 7)
		if _, ok := keyMotion(k); ok {
			t.Errorf("%s: motion out of nowhere", k)
		}
		k = withMotion(k, 12)
		if n, ok := keyMotion(k); !ok || n != 12 {
			t.Errorf("%s: %d %v", k, n, ok)
		}
		if cam, at, ok := ParseKey("p", k); !ok || cam != "yard" || !at.Equal(start) {
			t.Errorf("%s: %s %v %v", k, cam, at, ok)
		}
	}
}
