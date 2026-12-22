// Package web holds Aerie's own web pages: the sign-in page, the menu script
// for a UI served from nvr.ui_dir, and the built TypeScript app in dist. They are embedded in the binary and served by the API. The dist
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
	//go:embed login.html
	LoginPage []byte
)
