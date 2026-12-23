package netinfo

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func addr(ip string) net.Addr {
	return &net.IPNet{IP: net.ParseIP(ip), Mask: net.CIDRMask(24, 32)}
}

func fakeSys(t *testing.T) string {
	t.Helper()
	sys := t.TempDir()
	for _, d := range []string{"eth0/device", "wlan0/device", "wlan0/wireless", "wg/x"} {
		if err := os.MkdirAll(filepath.Join(sys, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return sys
}

func TestRead(t *testing.T) {
	const up = net.FlagUp | net.FlagRunning
	i := read(fakeSys(t), []iface{
		{"lo", up | net.FlagLoopback, []net.Addr{addr("127.0.0.1")}},
		{"docker0", up, []net.Addr{addr("172.17.0.1")}},
		{"wg", up, []net.Addr{addr("10.0.0.2")}},
		{"wlan0", up, []net.Addr{addr("192.168.2.5")}},
		{"eth0", up, []net.Addr{addr("fe80::1"), addr("169.254.1.1"), addr("192.168.1.5")}},
	})
	var got []string
	for _, a := range i.Addresses {
		got = append(got, a.Kind+" "+a.IP)
	}
	want := []string{"lan 192.168.1.5", "wifi 192.168.2.5", "other 10.0.0.2"}
	if !slices.Equal(got, want) || !i.LAN || !i.WiFiCard {
		t.Fatalf("got %v lan=%v card=%v", got, i.LAN, i.WiFiCard)
	}
}

func TestReadWithoutCable(t *testing.T) {
	i := read(fakeSys(t), []iface{
		{"eth0", net.FlagUp, []net.Addr{addr("192.168.1.5")}}, // no carrier
		{"wlan0", net.FlagUp | net.FlagRunning, []net.Addr{addr("192.168.2.5")}},
	})
	if i.LAN || !i.WiFiCard || len(i.Addresses) != 1 {
		t.Fatalf("got %+v", i)
	}
}

func TestScan(t *testing.T) {
	run := func(_ context.Context, _ string, args ...string) (string, error) {
		if slices.Contains(args, "connection") {
			return "Home:802-11-wireless\nWired:802-3-ethernet\n", nil
		}
		return " :Home:40:WPA2\n" + ` :Cafe\:5G:90:` + "\n*:Home:30:WPA2\n ::99:WPA2\n :Home:80:WPA2\n", nil
	}
	got, err := Scan(context.Background(), run)
	if err != nil {
		t.Fatal(err)
	}
	want := []Network{
		{SSID: "Home", Signal: 30, Secure: true, Active: true, Known: true},
		{SSID: "Cafe:5G", Signal: 90},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("got %+v", got)
	}
}

func TestCheck(t *testing.T) {
	for _, c := range []struct {
		ssid, password string
		ok             bool
	}{
		{"Home", "", true},
		{"Home", "password1", true},
		{"Home", strings.Repeat("a", 64), true},
		{"Home", strings.Repeat("z", 64), false},
		{"Home", "short", false},
		{"Home", "pass\nword123", false},
		{"", "password1", false},
		{strings.Repeat("x", 33), "", false},
		{"a\nb", "", false},
	} {
		if err := Check(c.ssid, c.password); (err == nil) != c.ok {
			t.Errorf("Check(%q, %q) = %v", c.ssid, c.password, err)
		}
	}
}

func TestConnectKeepsPasswordOffTheCommandLine(t *testing.T) {
	var args []string
	var stdin string
	run := func(_ context.Context, in string, a ...string) (string, error) {
		stdin, args = in, a
		return "", errors.New("bad secret hunter2hunter")
	}
	err := Connect(context.Background(), run, "Home", "hunter2hunter")
	if stdin != "hunter2hunter\n" || strings.Contains(strings.Join(args, " "), "hunter2") || !slices.Contains(args, "--ask") {
		t.Fatalf("args %q stdin %q", args, stdin)
	}
	if err == nil || strings.Contains(err.Error(), "hunter2") {
		t.Fatalf("error %v", err)
	}
}
