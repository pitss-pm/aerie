// Package mobile is the Android (and iOS) binding of Aerie, built with
// gomobile:
//
//	gomobile bind -target=android -androidapi 21 -o aerie.aar ./mobile
//
// The app runs one node in-process from a foreground service. It passes the
// configuration as a string, so nothing is read from or written to storage.
package mobile

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"path/filepath"
	"strings"
	"sync"

	"aerie/internal/api"
	"aerie/internal/config"
	"aerie/internal/node"
	"aerie/internal/source"
)

// Logger receives log lines; implement it in Kotlin to forward to Logcat.
type Logger interface {
	Log(level, line string)
}

var (
	mu      sync.Mutex
	current *instance
)

type instance struct {
	n      *node.Node
	cancel context.CancelFunc
	done   chan struct{}
}

type logWriter struct{ l Logger }

func (w logWriter) Write(p []byte) (int, error) {
	for _, line := range bytes.Split(bytes.TrimRight(p, "\n"), []byte("\n")) {
		s := string(line)
		level := "info"
		for _, lv := range []string{"DEBUG", "WARN", "ERROR"} {
			if strings.Contains(s, "level="+lv) {
				level = strings.ToLower(lv)
			}
		}
		w.l.Log(level, s)
	}
	return len(p), nil
}

// Start runs a node. deviceID is used as node.id when the configuration
// does not set one (Android hostnames are all "localhost").
// stateDir, when not empty, keeps the mesh's cameras and storage for the next
// start, so that the phone can record when the other nodes are gone.
func Start(configYAML, deviceID, stateDir string, logger Logger) error {
	mu.Lock()
	defer mu.Unlock()
	if current != nil {
		return errors.New("already running")
	}
	config.DefaultNodeID = sanitize(deviceID)
	cfg, err := config.Parse([]byte(configYAML))
	if err != nil {
		return err
	}
	if stateDir != "" {
		cfg.Node.PoolFile = filepath.Join(stateDir, "pool.bin")
		cfg.Node.SettingsFile = filepath.Join(stateDir, "settings.yml")
	}
	// Cameras that join this phone's network get new addresses: keep looking.
	cfg.Discovery.Auto = true
	loadErr := cfg.LoadSettings()
	var log *slog.Logger
	if logger != nil {
		log = slog.New(slog.NewTextHandler(logWriter{logger}, &slog.HandlerOptions{Level: slog.LevelInfo}))
	} else {
		log = slog.New(slog.DiscardHandler)
	}
	if loadErr != nil {
		log.Warn("saved settings cannot be used", "err", loadErr)
	}
	n, err := node.New(cfg, log)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	inst := &instance{n: n, cancel: cancel, done: make(chan struct{})}
	if cfg.API.Listen != "" {
		go api.New(n).ListenAndServe(ctx, cfg.API.Listen)
	}
	go func() {
		defer close(inst.done)
		if err := n.Run(ctx); err != nil {
			log.Error("node stopped", "err", err)
		}
	}()
	current = inst
	return nil
}

// Stop stops the node, uploading what is buffered within the configured
// shutdown timeout.
func Stop() {
	mu.Lock()
	inst := current
	current = nil
	mu.Unlock()
	if inst != nil {
		inst.cancel()
		<-inst.done
	}
}

// Running reports whether a node is running.
func Running() bool {
	mu.Lock()
	defer mu.Unlock()
	return current != nil
}

// Stats returns the node status as JSON ("" when stopped).
func Stats() string {
	mu.Lock()
	inst := current
	mu.Unlock()
	if inst == nil {
		return ""
	}
	b, _ := json.Marshal(inst.n.Status())
	return string(b)
}

// Overview returns the mesh as this node sees it, as JSON ("" when stopped).
func Overview() string {
	mu.Lock()
	inst := current
	mu.Unlock()
	if inst == nil {
		return ""
	}
	b, _ := json.Marshal(inst.n.Overview())
	return string(b)
}

// SetNetworks names the networks the phone is on, as "address/bits" separated
// by commas, so that cameras can be searched for on them.
func SetNetworks(cidrs string) {
	mu.Lock()
	inst := current
	mu.Unlock()
	if inst != nil && cidrs != "" {
		inst.n.SetNetworks(strings.Split(cidrs, ","))
	}
}

// SetDNS follows the phone to another network's name server.
func SetDNS(server string) { node.SetDNS(server) }

// SetBattery reports the battery so a phone about to die hands its cameras
// to its peers. Call it from a battery broadcast receiver.
func SetBattery(percent int, charging bool) {
	mu.Lock()
	inst := current
	mu.Unlock()
	if inst != nil {
		inst.n.SetBattery(percent, charging)
	}
}

// SetTemperature reports the phone's temperature in degrees Celsius. Call it
// with the battery's, from the same broadcast receiver.
func SetTemperature(celsius float64) {
	mu.Lock()
	inst := current
	mu.Unlock()
	if inst != nil {
		inst.n.SetTemperature(celsius)
	}
}

// UpdatePool replaces the camera pool; the change spreads to every node.
func UpdatePool(poolYAML string) error {
	mu.Lock()
	inst := current
	mu.Unlock()
	if inst == nil {
		return errors.New("not running")
	}
	p, err := config.ParsePool([]byte(poolYAML))
	if err != nil {
		return err
	}
	return inst.n.UpdatePool(p)
}

// Version returns the Aerie version.
func Version() string { return source.Version }

func sanitize(id string) string {
	var b strings.Builder
	for _, r := range id {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			b.WriteRune(r)
		default:
			b.WriteRune('-')
		}
	}
	s := b.String()
	if len(s) > 64 {
		s = s[:64]
	}
	return s
}
