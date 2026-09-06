// Package web holds Aerie's own web pages: the mesh view, the settings page,
// the menu script and the style they share, and the built TypeScript app in
// dist. They are embedded in the binary and served by the API. The dist
// directory only holds a placeholder until `make web` builds the app.
package web

import "embed"

var (
	//go:embed all:dist
	Dist embed.FS
	//go:embed mesh.html
	MeshPage []byte
	//go:embed settings.html
	SettingsPage []byte
	//go:embed menu.js
	MenuScript []byte
	//go:embed style.css
	StyleSheet []byte
	//go:embed logo.svg
	Logo []byte
	//go:embed login.html
	LoginPage []byte
)
