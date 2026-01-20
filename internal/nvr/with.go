package nvr

import (
	"net/url"
	"slices"
	"sort"
)

// With returns a configuration that also has the cameras of urls which the
// file lacks: those found while running. Each is set up like the file's camera
// with the most similar address.
func (c *Config) With(urls map[string]string) *Config {
	var extra []string
	for name := range urls {
		if !slices.Contains(c.Cameras, name) {
			extra = append(extra, name)
		}
	}
	if len(extra) == 0 || len(c.Cameras) == 0 {
		return c
	}
	sort.Strings(extra)
	out := &Config{raw: c.raw, doc: clone(c.doc).(object), Cameras: slices.Clone(c.Cameras)}
	cams := section(out.doc, "cameras")
	for _, name := range extra {
		like := c.Cameras[0]
		for _, n := range c.Cameras {
			if same(urls[name], urls[n]) {
				like = n
				break
			}
		}
		cam := clone(cams[like]).(object)
		cam["name"] = name
		ff := section(cam, "ffmpeg")
		ff["inputs"] = []any{object{"path": urls[name], "roles": []any{"record", "detect"}, "global_args": []any{}, "hwaccel_args": []any{}, "input_args": []any{}}}
		section(cam, "live")["streams"] = object{name: name}
		cams[name] = cam
		out.Cameras = append(out.Cameras, name)
	}
	sort.Strings(out.Cameras)
	return out
}

// same tells whether two addresses differ only in the device.
func same(a, b string) bool {
	x, err1 := url.Parse(a)
	y, err2 := url.Parse(b)
	return err1 == nil && err2 == nil && x.Scheme == y.Scheme && x.Port() == y.Port() && x.Path == y.Path
}
