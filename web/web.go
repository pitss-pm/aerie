// Package web holds Aerie's own web pages: the mesh view, the settings page,
// the menu script and the style they share. They are embedded in the binary,
// like a static web build served by its API.
package web

import _ "embed"

var (
	//go:embed index.html
	IndexPage []byte
	//go:embed app.js
	AppScript []byte
	//go:embed playback.html
	PlaybackPage []byte
	//go:embed playback.js
	PlaybackScript []byte
	//go:embed system.html
	SystemPage []byte
	//go:embed system.js
	SystemScript []byte
	//go:embed review.html
	ReviewPage []byte
	//go:embed review.js
	ReviewScript []byte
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
)
