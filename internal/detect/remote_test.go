package detect

import (
	"bytes"
	"context"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func pixels(b []byte) [][3]byte {
	out := make([][3]byte, len(b)/3)
	for i := range out {
		out[i] = [3]byte{b[3*i], b[3*i+1], b[3*i+2]}
	}
	return out
}

// Square turns a gray picture into gray BGR and a colour one into BGR with its
// chroma.
func TestSquare(t *testing.T) {
	gray := Frame{W: 2, H: 2, Y: []byte{81, 81, 81, 81}}
	for i, p := range pixels(Square(gray, 0, 0, 2, 2)) {
		if p != [3]byte{76, 76, 76} {
			t.Fatalf("gray pixel %d = %v", i, p)
		}
	}
	colour := Frame{W: 2, H: 2, Y: []byte{81, 81, 81, 81}, U: []byte{90}, V: []byte{240}}
	for i, p := range pixels(Square(colour, 0, 0, 2, 2)) {
		if p != [3]byte{0, 24, 255} { // blue, green, red
			t.Fatalf("colour pixel %d = %v", i, p)
		}
	}
}

// What lies outside the picture is black, and only that part.
func TestSquareOutsideIsBlack(t *testing.T) {
	f := Frame{W: 2, H: 2, Y: []byte{81, 81, 81, 81}}
	for i, p := range pixels(Square(f, -10, -10, 4, 4)) {
		if p != [3]byte{} {
			t.Fatalf("pixel %d of a square outside the picture = %v", i, p)
		}
	}

	// Samples fall at 0, 1, 1, 2 in both directions, so the last row and
	// column of a side of 3 are outside the 2x2 picture.
	out := Square(f, 0, 0, 3, 4)
	for j := range 4 {
		for i := range 4 {
			o := (j*4 + i) * 3
			p := [3]byte{out[o], out[o+1], out[o+2]}
			if i == 3 || j == 3 {
				if p != [3]byte{} {
					t.Fatalf("pixel %d,%d outside = %v", i, j, p)
				}
			} else if p != [3]byte{76, 76, 76} {
				t.Fatalf("pixel %d,%d inside = %v", i, j, p)
			}
		}
	}

	if p := pixels(Square(f, 0, 0, 0, 2)); len(p) != 4 || p[0] != [3]byte{} {
		t.Fatalf("side 0 = %v", p)
	}
}

// grayY is the BGR of one gray luma value.
func grayY(v byte) [3]byte {
	c := 1.164 * max(float64(v)-16, 0)
	b := byte(math.Max(0, math.Min(255, math.Round(c))))
	return [3]byte{b, b, b}
}

// Crop cuts any box and resizes it to the asked size: a square box and size is
// Square, sampling is by cell, and what lies outside the picture is black.
func TestCrop(t *testing.T) {
	f := Frame{W: 4, H: 4}
	for i := range 16 {
		f.Y = append(f.Y, byte(100+i))
	}
	if got, want := Crop(f, Box{1, 1, 4, 4}, 3, 3), Square(f, 1, 1, 3, 3); !bytes.Equal(got, want) {
		t.Fatalf("Crop of a square = %v, Square = %v", got, want)
	}

	// A 4x2 box into 2x1 samples the middle of each cell: (1,1) and (3,1).
	got := pixels(Crop(f, Box{0, 0, 4, 2}, 2, 1))
	want := [][3]byte{grayY(105), grayY(107)}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("wide crop = %v, want %v", got, want)
	}

	// A 2x4 box into 1x2 samples (1,1) and (1,3).
	got = pixels(Crop(f, Box{0, 0, 2, 4}, 1, 2))
	want = [][3]byte{grayY(105), grayY(113)}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("tall crop = %v, want %v", got, want)
	}

	// Colour keeps its chroma, as Square does.
	colour := Frame{W: 2, H: 2, Y: []byte{81, 81, 81, 81}, U: []byte{90}, V: []byte{240}}
	for i, p := range pixels(Crop(colour, Box{0, 0, 2, 2}, 2, 2)) {
		if p != [3]byte{0, 24, 255} {
			t.Fatalf("colour pixel %d = %v", i, p)
		}
	}

	// An empty box, a box outside the picture and an empty picture are black.
	for name, got := range map[string][]byte{
		"empty box":   Crop(f, Box{2, 2, 2, 4}, 2, 2),
		"outside":     Crop(f, Box{-4, -4, 0, 0}, 2, 2),
		"empty frame": Crop(Frame{}, Box{0, 0, 1, 1}, 1, 1),
	} {
		if len(got) == 0 || !bytes.Equal(got, make([]byte, len(got))) {
			t.Fatalf("%s = %v, want black", name, got)
		}
	}
}

// Embed sends the person crop and returns the detector's fingerprint.
func TestRemoteEmbed(t *testing.T) {
	f := Frame{W: 64, H: 64, Y: make([]byte, 64*64)}
	box := Box{8, 8, 40, 60}
	var sent []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/embed" {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		if ct := r.Header.Get("Content-Type"); ct != "application/octet-stream" {
			t.Errorf("content type %q", ct)
		}
		sent, _ = io.ReadAll(r.Body)
		io.WriteString(w, `{"embedding":[0.5,-0.25]}`)
	}))
	defer srv.Close()

	got, err := NewRemote(srv.URL+"/").Embed(context.Background(), f, box)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0] != 0.5 || got[1] != -0.25 {
		t.Fatalf("embedding = %v", got)
	}
	if want := Crop(f, box, PersonWidth, PersonHeight); !bytes.Equal(sent, want) {
		t.Fatalf("sent %d bytes, want the %dx%d crop (%d bytes)", len(sent), PersonWidth, PersonHeight, len(want))
	}
}

// Embed fails with the detector's status, a broken answer or no fingerprint.
func TestRemoteEmbedErrors(t *testing.T) {
	f := Frame{W: 8, H: 8, Y: make([]byte, 64)}
	box := Box{0, 0, 8, 8}
	serve := func(t *testing.T, body string, status int) *Remote {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
			io.WriteString(w, body)
		}))
		t.Cleanup(srv.Close)
		return NewRemote(srv.URL)
	}

	// A detector without the re-identification model answers 404.
	if _, err := serve(t, "not found", http.StatusNotFound).Embed(context.Background(), f, box); err == nil || !strings.Contains(err.Error(), "404") {
		t.Fatalf("404: %v", err)
	}
	if _, err := serve(t, "busy", http.StatusServiceUnavailable).Embed(context.Background(), f, box); err == nil || !strings.Contains(err.Error(), "503") {
		t.Fatalf("503: %v", err)
	}
	for _, c := range []struct{ name, body, want string }{
		{"not json", `{"embedding":`, ""},
		{"no field", `{}`, "no embedding"},
		{"empty", `{"embedding":[]}`, "no embedding"},
	} {
		t.Run(c.name, func(t *testing.T) {
			_, err := serve(t, c.body, http.StatusOK).Embed(context.Background(), f, box)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("err = %v, want %q", err, c.want)
			}
		})
	}

	// A detector that is gone is an error, not an empty fingerprint.
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	url := srv.URL
	srv.Close()
	if _, err := NewRemote(url).Embed(context.Background(), f, box); err == nil {
		t.Fatal("a closed detector answered")
	}
}

// Find sends the square of the frame and maps the detector's boxes back into
// the frame's pixels, dropping the ones that cover nothing.
func TestRemoteFind(t *testing.T) {
	f := Frame{W: 640, H: 480, Y: make([]byte, 640*480)}
	var sent []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/detect" {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		if ct := r.Header.Get("Content-Type"); ct != "application/octet-stream" {
			t.Errorf("content type %q", ct)
		}
		sent, _ = io.ReadAll(r.Body)
		io.WriteString(w, `{"objects":[
			["person", 0.75, 0.1, 0.2, 0.5, 0.6],
			["dog", 0.4, 0.0, 0.0, 1.0, 1.0],
			["zero", 0.9, 0.5, 0.5, 0.5, 0.6],
			["gone", 0.8, -1.0, -1.0, -0.5, -0.5]]}`)
	}))
	defer srv.Close()

	got, err := NewRemote(srv.URL+"/").Find(context.Background(), f, 100, 50, 200)
	if err != nil {
		t.Fatal(err)
	}
	want := []Detection{
		{Label: "person", Score: 0.75, Box: Box{120, 90, 200, 170}},
		{Label: "dog", Score: 0.4, Box: Box{100, 50, 300, 250}},
	}
	if len(got) != len(want) {
		t.Fatalf("found %+v", got)
	}
	for i := range want {
		if got[i].Label != want[i].Label || math.Abs(got[i].Score-want[i].Score) > 1e-9 || got[i].Box != want[i].Box {
			t.Fatalf("found %+v, want %+v", got, want)
		}
	}
	if !bytes.Equal(sent, Square(f, 100, 50, 200, RemoteSize)) {
		t.Fatalf("sent %d bytes, not the square", len(sent))
	}
}

func TestRemoteFindErrors(t *testing.T) {
	f := Frame{W: 64, H: 64, Y: make([]byte, 64*64)}
	serve := func(t *testing.T, body string, status int) *Remote {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
			io.WriteString(w, body)
		}))
		t.Cleanup(srv.Close)
		return NewRemote(srv.URL)
	}

	if _, err := serve(t, "nope", http.StatusBadGateway).Find(context.Background(), f, 0, 0, 32); err == nil || !strings.Contains(err.Error(), "502") {
		t.Fatalf("bad status: %v", err)
	}

	for _, c := range []struct{ name, body, want string }{
		{"short object", `{"objects":[["person",0.5,0,0,1]]}`, "5 values, not 6"},
		{"label is not a string", `{"objects":[[7,0.5,0,0,1,1]]}`, "malformed object"},
		{"coordinate is not a number", `{"objects":[["person",0.5,"0",0,1,1]]}`, "malformed object"},
		{"not json", `{"objects":`, ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			_, err := serve(t, c.body, http.StatusOK).Find(context.Background(), f, 0, 0, 32)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("err = %v, want %q", err, c.want)
			}
		})
	}
}
