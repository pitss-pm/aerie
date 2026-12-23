// Package web holds the menu script for a UI served from nvr.ui_dir, the logo,
// and the built TypeScript app in dist, which has Aerie's own pages. They are embedded in the binary and served by the API. The dist
// directory only holds a placeholder until `make web` builds the app.
package web

import "embed"

var (
	//go:embed all:dist
	Dist embed.FS
	//go:embed menu.js
	MenuScript []byte
	//go:embed logo.svg
	Logo []byte
)
