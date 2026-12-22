// Package discover finds cameras on the local network that are like the ones
// already configured: they listen on the same port, name the same RTSP
// software, and send video at the same path.
package discover

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/textproto"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/bluenviron/gortsplib/v5"
	"github.com/bluenviron/gortsplib/v5/pkg/base"
	"github.com/bluenviron/gortsplib/v5/pkg/format"
)

// maxHosts bounds what one scan asks, a /22.
const maxHosts = 4096

// Known is a configured camera.
type Known struct {
	Name string
	URL  string
}

// Found is a device that is like a configured camera.
type Found struct {
	// Address is host:port.
	Address string `json:"address"`
	// Like names the camera it resembles, whose address pattern works.
	Like string `json:"like"`
	// MAC is empty when the system does not tell.
	MAC string `json:"mac,omitempty"`
	// Problem says why it cannot be used; empty when it sends video.
	Problem string `json:"problem,omitempty"`
	// URL is where its video is, when it told that itself. It can hold a
	// password, so it is never shown.
	URL string `json:"-"`
}

func parse(raw string) (*url.URL, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "rtsp" || u.Hostname() == "" {
		return nil, false
	}
	return u, true
}

// Address is a camera URL's host:port, "" when it is not RTSP.
func Address(raw string) string {
	u, ok := parse(raw)
	if !ok {
		return ""
	}
	port := u.Port()
	if port == "" {
		port = "554"
	}
	return net.JoinHostPort(u.Hostname(), port)
}

// WithAddress is a camera URL pointed at another device.
func WithAddress(raw, address string) (string, bool) {
	u, ok := parse(raw)
	if !ok {
		return "", false
	}
	u.Host = address
	return u.String(), true
}

// MAC looks an address up in the neighbour table (Linux).
func MAC(address string) string {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		host = address
	}
	b, err := os.ReadFile("/proc/net/arp")
	if err != nil {
		return ""
	}
	for _, l := range strings.Split(string(b), "\n") {
		f := strings.Fields(l)
		if len(f) >= 4 && f[0] == host && f[3] != "00:00:00:00:00:00" {
			return strings.ToLower(f[3])
		}
	}
	return ""
}

// Candidates lists the addresses worth asking: for every camera on a private
// network, its whole subnet on the camera's port. extra names more networks
// in CIDR form.
func Candidates(known []Known, extra []string) []string {
	local := []netip.Prefix{}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if p, err := netip.ParsePrefix(a.String()); err == nil && p.Addr().Is4() {
			local = append(local, p)
		}
	}
	type scan struct {
		net  netip.Prefix
		port string
	}
	var scans []scan
	add := func(p netip.Prefix, port string) {
		if s := (scan{p.Masked(), port}); !slices.Contains(scans, s) {
			scans = append(scans, s)
		}
	}
	ports := []string{}
	for _, k := range known {
		host, port, err := net.SplitHostPort(Address(k.URL))
		if err != nil {
			continue
		}
		ports = append(ports, port)
		ip, err := netip.ParseAddr(host)
		if err != nil || !ip.Is4() || !ip.IsPrivate() {
			continue
		}
		p := netip.PrefixFrom(ip, 24)
		for _, l := range local {
			if l.Contains(ip) && l.Bits() >= 22 {
				p = netip.PrefixFrom(ip, l.Bits())
			}
		}
		add(p, port)
	}
	for _, e := range extra {
		if p, err := netip.ParsePrefix(e); err == nil && p.Addr().Is4() && p.Addr().IsPrivate() && p.Bits() >= 22 {
			for _, port := range ports {
				add(p, port)
			}
		}
	}
	own := map[netip.Addr]bool{}
	for _, l := range local {
		own[l.Addr()] = true
	}
	var out []string
	seen := map[string]bool{}
	for _, s := range scans {
		for ip := s.net.Addr().Next(); s.net.Contains(ip.Next()) && len(out) < maxHosts; ip = ip.Next() {
			a := net.JoinHostPort(ip.String(), s.port)
			if !own[ip] && !seen[a] {
				seen[a], out = true, append(out, a)
			}
		}
	}
	return out
}

// Fingerprint is what a device's RTSP software calls itself. It sends nothing
// that is secret.
func Fingerprint(ctx context.Context, address string) (string, error) {
	d := net.Dialer{Timeout: time.Second}
	c, err := d.DialContext(ctx, "tcp", address)
	if err != nil {
		return "", err
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := fmt.Fprintf(c, "OPTIONS rtsp://%s/ RTSP/1.0\r\nCSeq: 1\r\n\r\n", address); err != nil {
		return "", err
	}
	r := textproto.NewReader(bufio.NewReaderSize(c, 4096))
	line, err := r.ReadLine()
	if err != nil || !strings.HasPrefix(line, "RTSP/") {
		return "", errors.New("not RTSP")
	}
	h, err := r.ReadMIMEHeader()
	if err != nil {
		return "", err
	}
	return "server=" + h.Get("Server") + " agent=" + h.Get("User-Agent"), nil
}

var (
	errPassword = errors.New("asks for a password that the camera it resembles does not have")
	errBasic    = errors.New("asks for the password in clear text, so it was not sent")
)

// describe checks that a URL sends video. A password is only sent after the
// device asked for it in a way that does not reveal it.
func describe(raw string) error {
	u, ok := parse(raw)
	if !ok {
		return errors.New("not an RTSP address")
	}
	password := u.User
	u.User = nil
	res, err := ask(u.String())
	if res != nil && res.StatusCode == base.StatusUnauthorized {
		if password == nil {
			return errPassword
		}
		if !strings.Contains(strings.Join(res.Header["WWW-Authenticate"], " "), "Digest") {
			return errBasic
		}
		u.User = password
		_, err = ask(u.String())
	}
	return err
}

func ask(raw string) (*base.Response, error) {
	u, err := base.ParseURL(raw)
	if err != nil {
		return nil, err
	}
	p := gortsplib.ProtocolTCP
	c := gortsplib.Client{Scheme: u.Scheme, Host: u.Host, Protocol: &p, ReadTimeout: 4 * time.Second, WriteTimeout: 4 * time.Second}
	if err := c.Start(); err != nil {
		return nil, err
	}
	defer c.Close()
	desc, res, err := c.Describe(u)
	if err != nil {
		return res, err
	}
	var h264 *format.H264
	var h265 *format.H265
	if desc.FindFormat(&h264) == nil && desc.FindFormat(&h265) == nil {
		return res, errors.New("has no H.264 or H.265 video")
	}
	return res, nil
}

// ownAddress asks a device over ONVIF for its stream and checks that it sends
// video. Whatever host it names, only the device that was found is used.
func ownAddress(ctx context.Context, address string, login Login) (string, error) {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return "", err
	}
	u, err := streamAddress(ctx, host, login)
	if err != nil {
		return "", err
	}
	u.Host, u.User = address, nil
	err = describe(u.String())
	if errors.Is(err, errPassword) && login.Username != "" {
		u.User = url.UserPassword(login.Username, login.Password)
		err = describe(u.String())
	}
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// Scan asks the candidates which of them are like a known camera. Addresses of
// known cameras are left out.
func Scan(ctx context.Context, known []Known, candidates []string, login Login) []Found {
	taken := map[string]bool{}
	prints := map[string][]Known{} // by fingerprint
	var mu sync.Mutex
	parallel(ctx, known, func(k Known) {
		a := Address(k.URL)
		if a == "" {
			return
		}
		mu.Lock()
		taken[a] = true
		mu.Unlock()
		if f, err := Fingerprint(ctx, a); err == nil {
			mu.Lock()
			prints[f] = append(prints[f], k)
			mu.Unlock()
		}
	})
	for f := range prints {
		slices.SortFunc(prints[f], func(a, b Known) int { return strings.Compare(a.Name, b.Name) })
	}
	// Cameras that do not answer, as after moving to another network, cannot
	// say what they are. Those without a password are looked for by their path.
	answered := map[string]bool{}
	for _, l := range prints {
		for _, k := range l {
			answered[k.Name] = true
		}
	}
	var silent []Known
	for _, k := range known {
		if u, ok := parse(k.URL); ok && u.User == nil && !answered[k.Name] {
			silent = append(silent, k)
		}
	}
	slices.SortFunc(silent, func(a, b Known) int { return strings.Compare(a.Name, b.Name) })
	var out []Found
	if len(prints) == 0 && len(silent) == 0 {
		return out
	}
	parallel(ctx, candidates, func(a string) {
		if taken[a] {
			return
		}
		f, err := Fingerprint(ctx, a)
		if err != nil {
			return
		}
		var problem error
		tried := map[string]bool{}
		alike := slices.Clone(prints[f])
		_, port, _ := net.SplitHostPort(a)
		for _, k := range silent {
			if _, p, _ := net.SplitHostPort(Address(k.URL)); p == port {
				alike = append(alike, k)
			}
		}
		for _, k := range alike {
			target, ok := WithAddress(k.URL, a)
			if !ok || tried[target] {
				continue
			}
			tried[target] = true
			err := describe(target)
			if err == nil {
				mu.Lock()
				out = append(out, Found{Address: a, Like: k.Name, MAC: MAC(a)})
				mu.Unlock()
				return
			}
			if problem == nil || errors.Is(err, errBasic) || errors.Is(err, errPassword) {
				problem = err
			}
		}
		// It streams somewhere of its own: ask it where.
		own := ""
		if problem != nil && login.Password != "" && ctx.Err() == nil {
			target, err := ownAddress(ctx, a, login)
			if err == nil {
				mu.Lock()
				out = append(out, Found{Address: a, Like: alike[0].Name, MAC: MAC(a), URL: target})
				mu.Unlock()
				return
			}
			if errors.Is(err, ErrRefused) {
				own = err.Error()
			}
		}
		if problem != nil {
			msg := "has its own stream address: add it from the camera's app, or set discovery.onvif to its ONVIF login"
			if errors.Is(problem, errBasic) || errors.Is(problem, errPassword) {
				msg = problem.Error()
			}
			if own != "" {
				msg = own
			}
			mu.Lock()
			out = append(out, Found{Address: a, Like: alike[0].Name, MAC: MAC(a), Problem: msg})
			mu.Unlock()
		}
	})
	slices.SortFunc(out, func(a, b Found) int { return strings.Compare(a.Address, b.Address) })
	return out
}

func parallel[T any](ctx context.Context, items []T, f func(T)) {
	var wg sync.WaitGroup
	slots := make(chan struct{}, 64)
	for _, it := range items {
		if ctx.Err() != nil {
			break
		}
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-slots }()
			f(it)
		}()
	}
	wg.Wait()
}

// virtual interfaces have no cameras behind them.
var virtual = []string{"lo", "docker", "br-", "veth", "virbr", "tun", "tap", "wg", "utun", "tailscale", "rmnet", "ccmni", "dummy", "awdl", "llw", "bridge"}

// LocalNetworks lists the private networks this machine is on, such as that of
// a phone's hotspot. Some systems (Android) do not allow asking.
func LocalNetworks() []string {
	var out []string
	ifaces, _ := net.Interfaces()
	for _, i := range ifaces {
		if i.Flags&net.FlagUp == 0 || slices.ContainsFunc(virtual, func(p string) bool { return strings.HasPrefix(i.Name, p) }) {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if p, err := netip.ParsePrefix(a.String()); err == nil && p.Addr().Is4() && p.Addr().IsPrivate() {
				out = append(out, netip.PrefixFrom(p.Addr(), max(p.Bits(), 22)).Masked().String())
			}
		}
	}
	return out
}
