package nvr

import (
	"net/url"
	"slices"
	"sort"
)

// With returns a configuration matching urls: base cameras renamed or removed
// in the pool disappear, and cameras added while running are set up like the
// kept camera with the most similar address.
func (c *Config) With(urls map[string]string) *Config {
	if len(c.Cameras) == 0 || len(urls) == 0 {
		return c
	}
	var kept, extra []string
	for _, name := range c.Cameras {
		if _, ok := urls[name]; ok {
			kept = append(kept, name)
		}
	}
	for name := range urls {
		if !slices.Contains(c.Cameras, name) {
			extra = append(extra, name)
		}
	}
	if len(extra) == 0 && len(kept) == len(c.Cameras) {
		return c
	}
	sort.Strings(extra)
	out := &Config{raw: c.raw, doc: clone(c.doc).(object), Cameras: append([]string{}, kept...)}
	baseCams := section(c.doc, "cameras")
	cams := section(out.doc, "cameras")
	for _, name := range c.Cameras {
		if _, ok := urls[name]; !ok {
			delete(cams, name)
		}
	}
	likeNames := kept
	if len(likeNames) == 0 {
		likeNames = c.Cameras
	}
	for _, name := range extra {
		like := likeNames[0]
		for _, n := range likeNames {
			if same(urls[name], urls[n]) {
				like = n
				break
			}
		}
		cam := clone(baseCams[like]).(object)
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
