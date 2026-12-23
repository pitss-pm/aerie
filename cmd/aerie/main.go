// Command aerie records network cameras into memory and uploads them to
// cloud storage, without ever writing to local disk.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"aerie/internal/api"
	"aerie/internal/config"
	"aerie/internal/node"
	"aerie/internal/nvr"
	"aerie/internal/source"
)

var version = "dev"

func main() {
	cfgSrc := flag.String("config", "", `configuration: a path, "-" for stdin, or an http(s) URL (default: $AERIE_CONFIG)`)
	level := flag.String("log-level", "info", "debug, info, warn or error")
	check := flag.Bool("check", false, "validate the configuration, print the pool with secrets masked, and exit")
	showVersion := flag.Bool("version", false, "print the version and exit")
	flag.Parse()
	if *showVersion {
		fmt.Println("aerie", version)
		return
	}
	source.Version = version

	var lvl slog.Level
	if err := lvl.UnmarshalText([]byte(*level)); err != nil {
		fmt.Fprintln(os.Stderr, "invalid -log-level:", err)
		os.Exit(2)
	}
	// Logs go to stderr only: Aerie writes no files.
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: lvl}))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	raw, err := node.LoadConfigBytes(ctx, *cfgSrc)
	if err != nil {
		log.Error("cannot read configuration", "err", err)
		os.Exit(1)
	}
	cfg, err := config.Parse(raw)
	if err != nil {
		log.Error("invalid configuration", "err", err)
		os.Exit(1)
	}
	// Remember a writable config file so the UI can write the current
	// configuration back to it. Stdin, a URL and AERIE_CONFIG are not paths.
	if s := *cfgSrc; s != "" && s != "-" &&
		!strings.HasPrefix(s, "http://") && !strings.HasPrefix(s, "https://") {
		cfg.SourcePath = s
	}
	var nvrConf *nvr.Config
	if cfg.NVR.Config != "" {
		b, err := os.ReadFile(cfg.NVR.Config)
		if err == nil {
			nvrConf, err = nvr.Parse(b)
		}
		if err == nil && len(cfg.Pool.Cameras) == 0 {
			cfg.Pool.Cameras = nvrConf.Pool()
			cfg.Pool.ApplyDefaults()
			err = cfg.Validate()
		}
		if err == nil {
			for name, c := range cfg.Pool.Cameras {
				if !nvrConf.Known(name) {
					continue
				}
				if c.RetainDays == 0 {
					c.RetainDays = nvrConf.RetainDays(name)
				}
				if c.Motion.Enabled == nil {
					c.Motion = nvrConf.Motion(name)
				}
				cfg.Pool.Cameras[name] = c
			}
			err = cfg.Validate()
		}
		if err != nil {
			log.Error("invalid nvr.config", "err", err)
			os.Exit(1)
		}
	}
	if err := cfg.LoadSettings(); err != nil {
		log.Error("the saved settings cannot be used; going by the configuration", "err", err)
	}
	n, err := node.New(cfg, log)
	if err != nil {
		log.Error("cannot start", "err", err)
		os.Exit(1)
	}
	if *check {
		b, _ := n.RedactedPool().Marshal()
		fmt.Printf("configuration is valid\nnode: %s\n\npool:\n%s", cfg.Node.ID, b)
		return
	}

	if cfg.API.Listen != "" {
		srv := api.New(n)
		srv.EnableAerie(log) // Aerie's own pages work without nvr.config
		if nvrConf != nil {
			srv.EnableNVR(nvrConf, cfg.NVR.UIDir, log)
		}
		go func() {
			log.Info("api listening", "addr", cfg.API.Listen)
			if err := srv.ListenAndServe(ctx, cfg.API.Listen); err != nil {
				log.Error("api stopped", "err", err)
				stop()
			}
		}()
	}
	if err := n.Run(ctx); err != nil {
		log.Error("node stopped", "err", err)
		os.Exit(1)
	}
}
