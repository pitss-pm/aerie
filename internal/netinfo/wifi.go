package netinfo

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
)

// Network is a Wi-Fi network in range.
type Network struct {
	SSID   string `json:"ssid"`
	Signal int    `json:"signal"` // 0..100
	Secure bool   `json:"secure"` // needs a password
	Active bool   `json:"active"` // the machine is on it
	Known  bool   `json:"known"`  // a password is saved
}

// Runner runs nmcli with stdin and returns its standard output.
type Runner func(ctx context.Context, stdin string, args ...string) (string, error)

// NMCLI is the real Runner.
func NMCLI(ctx context.Context, stdin string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "nmcli", args...)
	cmd.Env = append(os.Environ(), "LC_ALL=C")
	cmd.Stdin = strings.NewReader(stdin)
	var out, fail strings.Builder
	cmd.Stdout, cmd.Stderr = &out, &fail
	if err := cmd.Run(); err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return "", errors.New("this node has no nmcli, so it cannot manage Wi-Fi")
		}
		if msg := strings.TrimSpace(fail.String()); msg != "" {
			return "", errors.New(msg)
		}
		return "", err
	}
	return out.String(), nil
}

// fields splits a line of nmcli's terse output, where ':' and '\' in a value
// are escaped.
func fields(line string) []string {
	var out []string
	var b strings.Builder
	for i := 0; i < len(line); i++ {
		switch c := line[i]; {
		case c == '\\' && i+1 < len(line):
			i++
			b.WriteByte(line[i])
		case c == ':':
			out = append(out, b.String())
			b.Reset()
		default:
			b.WriteByte(c)
		}
	}
	return append(out, b.String())
}

// Scan lists the networks in range, the current one first, then by signal.
func Scan(ctx context.Context, run Runner) ([]Network, error) {
	out, err := run(ctx, "", "-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list", "--rescan", "auto")
	if err != nil {
		return nil, err
	}
	// Saved connections are named after their network by default.
	known := map[string]bool{}
	if saved, err := run(ctx, "", "-t", "-f", "NAME,TYPE", "connection", "show"); err == nil {
		for _, l := range strings.Split(saved, "\n") {
			if f := fields(l); len(f) == 2 && f[1] == "802-11-wireless" {
				known[f[0]] = true
			}
		}
	}
	best := map[string]Network{}
	for _, l := range strings.Split(out, "\n") {
		f := fields(l)
		if len(f) != 4 || f[1] == "" { // hidden networks have no name
			continue
		}
		signal, _ := strconv.Atoi(f[2])
		n := Network{SSID: f[1], Signal: signal, Secure: f[3] != "" && f[3] != "--", Active: f[0] == "*", Known: known[f[1]]}
		// One network may have several access points.
		if was, ok := best[n.SSID]; !ok || n.Active || !was.Active && n.Signal > was.Signal {
			best[n.SSID] = n
		}
	}
	list := []Network{}
	for _, n := range best {
		list = append(list, n)
	}
	slices.SortFunc(list, func(a, b Network) int {
		switch {
		case a.Active != b.Active:
			if a.Active {
				return -1
			}
			return 1
		case a.Signal != b.Signal:
			return b.Signal - a.Signal
		}
		return strings.Compare(a.SSID, b.SSID)
	})
	return list, nil
}

// Check says whether a name and password can be a Wi-Fi network's. An empty
// password is for an open or saved network.
func Check(ssid, password string) error {
	control := func(r rune) bool { return r < ' ' || r == 0x7f }
	if ssid == "" || len(ssid) > 32 || strings.ContainsFunc(ssid, control) {
		return errors.New("that is not a network name")
	}
	if password == "" {
		return nil
	}
	if _, err := hex.DecodeString(password); len(password) == 64 && err == nil {
		return nil
	}
	if len(password) < 8 || len(password) > 63 || strings.ContainsFunc(password, control) {
		return errors.New("a Wi-Fi password has 8 to 63 characters")
	}
	return nil
}

// Connect joins a network. The password goes to nmcli on its standard input,
// never on the command line, where other users of the machine could read it.
func Connect(ctx context.Context, run Runner, ssid, password string) error {
	if err := Check(ssid, password); err != nil {
		return err
	}
	args := []string{"--wait", "30"}
	stdin := ""
	if password != "" {
		args, stdin = append(args, "--ask"), password+"\n"
	}
	if _, err := run(ctx, stdin, append(args, "device", "wifi", "connect", ssid)...); err != nil {
		msg := err.Error()
		if password != "" {
			msg = strings.ReplaceAll(msg, password, "*")
		}
		return fmt.Errorf("could not join %s: %s", ssid, msg)
	}
	return nil
}
