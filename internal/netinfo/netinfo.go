// Package netinfo tells how this machine is connected, and lets its Wi-Fi
// network be chosen through NetworkManager.
package netinfo

import (
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Address is one IPv4 address of this machine.
type Address struct {
	Interface string `json:"interface"`
	IP        string `json:"ip"`
	Kind      string `json:"kind"` // lan, wifi or other
}

// Info is how the machine is connected.
type Info struct {
	Addresses []Address
	LAN       bool // a wired interface has an address
	WiFiCard  bool
}

const sysfs = "/sys/class/net"

// virtual names the bridges and pairs that containers bring along.
var virtual = []string{"docker", "br-", "veth", "virbr", "cni"}

type iface struct {
	name  string
	flags net.Flags
	addrs []net.Addr
}

// Read looks at the machine's interfaces.
func Read() Info {
	all, err := net.Interfaces()
	if err != nil {
		return Info{}
	}
	var in []iface
	for _, i := range all {
		addrs, _ := i.Addrs()
		in = append(in, iface{i.Name, i.Flags, addrs})
	}
	return read(sysfs, in)
}

func read(sys string, interfaces []iface) Info {
	info := Info{Addresses: []Address{}}
	exists := func(p ...string) bool {
		_, err := os.Stat(filepath.Join(p...))
		return err == nil
	}
	for _, i := range interfaces {
		if i.flags&net.FlagLoopback != 0 || slices.ContainsFunc(virtual, func(p string) bool { return strings.HasPrefix(i.name, p) }) {
			continue
		}
		kind := "other"
		if exists(sys, i.name, "wireless") {
			kind, info.WiFiCard = "wifi", true
		} else if exists(sys, i.name, "device") {
			kind = "lan"
		}
		if i.flags&net.FlagUp == 0 || i.flags&net.FlagRunning == 0 {
			continue
		}
		for _, a := range i.addrs {
			n, ok := a.(*net.IPNet)
			if !ok || n.IP.To4() == nil || !n.IP.IsGlobalUnicast() {
				continue
			}
			info.Addresses = append(info.Addresses, Address{i.name, n.IP.String(), kind})
			info.LAN = info.LAN || kind == "lan"
		}
	}
	order := map[string]int{"lan": 0, "wifi": 1, "other": 2}
	slices.SortStableFunc(info.Addresses, func(a, b Address) int { return order[a.Kind] - order[b.Kind] })
	return info
}
