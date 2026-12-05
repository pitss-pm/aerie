// Package nvr implements the configuration model: it reads its
// config.yml and renders the document that its web UI and API clients expect
// from /api/config.
package nvr

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"os"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"aerie/internal/config"
	"aerie/internal/redact"
)

// defaults.json is the configuration model output for
// an empty configuration, with the per camera defaults under "camera".
//
//go:embed defaults.json
var defaultsJSON []byte

type object = map[string]any

// Config is a resolved NVR configuration.
type Config struct {
	raw     []byte
	doc     object // with credentials; never leaves this package
	Cameras []string
}

// inherited lists the sections a camera takes from the top level.
var inherited = []string{"audio", "birdseye", "detect", "face_recognition", "ffmpeg", "genai", "live", "lpr",
	"motion", "notifications", "objects", "record", "review", "snapshots", "timestamp_style"}

// envRef reads Aerie's {AERIE_*} environment references.
var envRef = regexp.MustCompile(`\{AERIE_[A-Za-z0-9_]+\}`)

// Parse resolves an NVR config.yml.
func Parse(raw []byte) (*Config, error) {
	var user object
	if err := yaml.Unmarshal(raw, &user); err != nil {
		return nil, fmt.Errorf("nvr config: %w", err)
	}
	var doc object
	if err := json.Unmarshal(defaultsJSON, &doc); err != nil {
		return nil, err
	}
	template := doc["camera"].(object)
	delete(doc, "camera")
	// Go through JSON so numbers have one type everywhere.
	b, err := json.Marshal(user)
	if err != nil {
		return nil, fmt.Errorf("nvr config: %w", err)
	}
	user = nil
	if err := json.Unmarshal([]byte(expandEnv(string(b))), &user); err != nil {
		return nil, err
	}

	userCams, _ := user["cameras"].(object)
	if len(userCams) == 0 {
		return nil, fmt.Errorf("nvr config: no cameras")
	}
	for k, v := range user {
		if k != "cameras" {
			doc[k] = merge(doc[k], v)
		}
	}
	c := &Config{raw: raw, doc: doc}
	cams := object{}
	for name, v := range userCams {
		uc, _ := v.(object)
		cam, err := camera(name, template, user, uc)
		if err != nil {
			return nil, err
		}
		cams[name] = cam
		c.Cameras = append(c.Cameras, name)
	}
	sort.Strings(c.Cameras)
	doc["cameras"] = cams
	colors := object{}
	for i, l := range c.Labels() {
		colors[l] = tab10[i%len(tab10)]
	}
	section(doc, "model")["colormap"] = colors
	return c, nil
}

func expandEnv(s string) string {
	return envRef.ReplaceAllStringFunc(s, func(m string) string {
		if v, ok := os.LookupEnv(m[1 : len(m)-1]); ok {
			q, _ := json.Marshal(v)
			return string(q[1 : len(q)-1])
		}
		return m
	})
}

func camera(name string, template, global, user object) (object, error) {
	cam := clone(template).(object)
	for _, s := range inherited {
		if g, ok := global[s].(object); ok {
			// Only what a camera can have: birdseye.width is global only.
			known := cam[s].(object)
			for k, v := range g {
				_, has := known[k]
				if has || s == "detect" || s == "ffmpeg" || s == "objects" {
					known[k] = merge(known[k], v)
				}
			}
		}
	}
	cam = merge(cam, user).(object)
	cam["name"] = name

	ff := section(cam, "ffmpeg")
	inputs, _ := ff["inputs"].([]any)
	if len(inputs) == 0 {
		return nil, fmt.Errorf("nvr config: camera %s has no ffmpeg inputs", name)
	}
	for i, in := range inputs {
		inputs[i] = merge(object{"global_args": []any{}, "hwaccel_args": []any{}, "input_args": []any{}}, in)
	}

	detect := section(cam, "detect")
	ud := section(user, "detect")
	gd := section(global, "detect")
	fps, _ := detect["fps"].(float64)
	derive := func(key string, v float64) {
		if ud[key] == nil && gd[key] == nil {
			detect[key] = v
		}
	}
	derive("min_initialized", float64(max(int(fps)/2, 1)))
	derive("max_disappeared", fps*5)
	st := section(detect, "stationary")
	for _, k := range []string{"interval", "threshold"} {
		if section(ud, "stationary")[k] == nil && section(gd, "stationary")[k] == nil {
			st[k] = fps * 10
		}
	}

	if live := section(cam, "live"); len(section(live, "streams")) == 0 {
		live["streams"] = object{name: name}
	}

	objects := section(cam, "objects")
	filters := object{}
	base := section(template, "objects")["filters"].(object)["person"]
	for _, label := range strs(objects["track"]) {
		filters[label] = merge(base, section(objects, "filters")[label])
	}
	objects["filters"] = filters

	for zone, z := range section(cam, "zones") {
		if zm, ok := z.(object); ok && zm["color"] == nil {
			zm["color"] = zoneColor(zone)
		}
	}
	for _, s := range []string{"audio", "motion", "notifications", "record"} {
		sec := section(cam, s)
		sec["enabled_in_config"] = sec["enabled"]
	}
	for _, s := range []string{"alerts", "detections"} {
		sec := section(section(cam, "review"), s)
		sec["enabled_in_config"] = sec["enabled"]
	}
	cam["enabled_in_config"] = cam["enabled"]
	return cam, nil
}

// tab10 is the matplotlib palette used for label colours.
var tab10 = []any{rgb(31, 119, 180), rgb(255, 127, 14), rgb(44, 160, 44), rgb(214, 39, 40), rgb(148, 103, 189),
	rgb(140, 86, 75), rgb(227, 119, 194), rgb(127, 127, 127), rgb(188, 189, 34), rgb(23, 190, 207)}

func rgb(r, g, b float64) []any { return []any{r, g, b} }

func zoneColor(name string) []any {
	h := fnv.New32a()
	h.Write([]byte(name))
	v := h.Sum32()
	return []any{float64(v & 0xff), float64(v >> 8 & 0xff), float64(v >> 16 & 0xff)}
}

// Document renders /api/config, without credentials.
func (c *Config) Document() map[string]any {
	d := clone(c.doc).(object)
	delete(section(d, "mqtt"), "password")
	delete(section(d, "proxy"), "auth_secret")
	delete(section(d, "genai"), "api_key")
	delete(d, "environment_vars")
	d["environment_vars"] = object{}
	d["plus"] = object{"enabled": false}
	streams := object{}
	for name, s := range section(section(d, "go2rtc"), "streams") {
		streams[name] = redactAll(s)
	}
	for _, name := range c.Cameras {
		cam := section(section(d, "cameras"), name)
		for _, in := range section(cam, "ffmpeg")["inputs"].([]any) {
			m := in.(object)
			m["path"] = redact.String(fmt.Sprint(m["path"]))
		}
		delete(section(cam, "onvif"), "password")
		delete(section(cam, "onvif"), "user")
		cam["ffmpeg_cmds"] = []any{}
		// Aerie can serve every camera live from memory, which the UI
		// recognises by a go2rtc stream of the camera's name.
		section(cam, "live")["streams"] = object{name: name}
		if streams[name] == nil {
			streams[name] = []any{"aerie:" + name}
		}
	}
	d["go2rtc"] = object{"streams": streams}
	return d
}

// Raw returns the source file with URL credentials masked.
func (c *Config) Raw() string { return redact.String(string(c.raw)) }

// CameraOn reads a switch such as ("detect", "enabled") of a camera.
func (c *Config) CameraOn(name string, path ...string) bool {
	m := section(section(c.doc, "cameras"), name)
	for _, p := range path[:len(path)-1] {
		m = section(m, p)
	}
	on, _ := m[path[len(path)-1]].(bool)
	return on
}

// Labels returns every tracked label.
func (c *Config) Labels() []string {
	out := []string{}
	for _, n := range c.Cameras {
		for _, l := range strs(section(section(section(c.doc, "cameras"), n), "objects")["track"]) {
			if !slices.Contains(out, l) {
				out = append(out, l)
			}
		}
	}
	sort.Strings(out)
	return out
}

// Pool derives the cameras to record: the input with the record role, and
// upload only where the NVR would record.
func (c *Config) Pool() map[string]config.CameraConfig {
	out := map[string]config.CameraConfig{}
	for _, name := range c.Cameras {
		cam := section(section(c.doc, "cameras"), name)
		inputs := section(cam, "ffmpeg")["inputs"].([]any)
		pick := inputs[0].(object)
		for _, in := range inputs {
			if slices.Contains(strs(in.(object)["roles"]), "record") {
				pick = in.(object)
				break
			}
		}
		enabled, upload := c.CameraOn(name, "enabled"), c.CameraOn(name, "record", "enabled")
		out[name] = config.CameraConfig{URL: fmt.Sprint(pick["path"]), Enabled: &enabled, Upload: &upload, RetainDays: c.RetainDays(name), Motion: c.Motion(name)}
	}
	return out
}

// RetainDays is how long the NVR would keep a camera's recordings.
func (c *Config) RetainDays(name string) float64 {
	d, _ := section(section(section(section(c.doc, "cameras"), name), "record"), "retain")["days"].(float64)
	return max(d, 0)
}

// Motion reads a camera's motion settings.
func (c *Config) Motion(name string) config.MotionConfig {
	cam := section(section(c.doc, "cameras"), name)
	m := section(cam, "motion")
	num := func(from object, key string) float64 {
		v, _ := from[key].(float64)
		return v
	}
	on, contrast := c.CameraOn(name, "motion", "enabled"), c.CameraOn(name, "motion", "improve_contrast")
	out := config.MotionConfig{Enabled: &on, ImproveContrast: &contrast,
		Threshold: int(num(m, "threshold")), ContourArea: int(num(m, "contour_area")),
		LightningThreshold: num(m, "lightning_threshold"), FrameAlpha: num(m, "frame_alpha"),
		OffDelay: config.Duration(num(m, "mqtt_off_delay") * float64(time.Second)), Mask: strs(m["mask"])}
	if s, _ := m["mask"].(string); s != "" {
		out.Mask = []string{s}
	}
	w, h := c.DetectSize(name)
	out.Width, out.Height = w&^1, h&^1
	out.FrameHeight = min(int(num(m, "frame_height")), out.Height)
	out.FPS = min(max(int(num(section(cam, "detect"), "fps")), 1), 30)
	out.ApplyDefaults()
	return out
}

func section(m object, key string) object {
	s, _ := m[key].(object)
	if s == nil {
		s = object{}
		if m != nil {
			m[key] = s
		}
	}
	return s
}

func strs(v any) []string {
	var out []string
	l, _ := v.([]any)
	for _, x := range l {
		out = append(out, fmt.Sprint(x))
	}
	return out
}

func redactAll(v any) any {
	switch t := v.(type) {
	case string:
		return redact.String(t)
	case []any:
		out := make([]any, len(t))
		for i, x := range t {
			out[i] = redactAll(x)
		}
		return out
	}
	return nil
}

func clone(v any) any {
	switch t := v.(type) {
	case object:
		out := make(object, len(t))
		for k, x := range t {
			out[k] = clone(x)
		}
		return out
	case []any:
		out := make([]any, len(t))
		for i, x := range t {
			out[i] = clone(x)
		}
		return out
	}
	return v
}

// merge returns base overlaid with over; maps merge, everything else is
// replaced. Neither argument is changed.
func merge(base, over any) any {
	if over == nil {
		return clone(base)
	}
	b, ok1 := base.(object)
	o, ok2 := over.(object)
	if !ok1 || !ok2 {
		return clone(over)
	}
	out := clone(b).(object)
	for k, v := range o {
		out[k] = merge(out[k], v)
	}
	return out
}

// TopicState is the per camera state sent over the websocket.
func (c *Config) TopicState(name string) map[string]any {
	on := func(p ...string) bool { return c.CameraOn(name, p...) }
	return map[string]any{
		"enabled": on("enabled"), "record": on("record", "enabled"), "audio": false,
		// Not implemented yet, so reported as off whatever the file says.
		"detect": false, "snapshots": false, "notifications": false, "notifications_suspended": 0,
		"autotracking": false, "alerts": on("review", "alerts", "enabled"), "detections": on("review", "detections", "enabled"),
	}
}

// CameraGroups returns the configured camera groups, name to camera names.
func (c *Config) CameraGroups() map[string][]string {
	out := map[string][]string{}
	for name, g := range section(c.doc, "camera_groups") {
		gm, ok := g.(object)
		if !ok {
			continue
		}
		if cams := strs(gm["cameras"]); len(cams) > 0 {
			out[name] = cams
		}
	}
	return out
}

// Known reports whether name is a configured camera.
func (c *Config) Known(name string) bool {
	return slices.Contains(c.Cameras, name) && !strings.Contains(name, "/")
}

// DetectSize is the resolution the UI draws a camera at.
func (c *Config) DetectSize(name string) (width, height int) {
	d := section(section(section(c.doc, "cameras"), name), "detect")
	w, _ := d["width"].(float64)
	h, _ := d["height"].(float64)
	if w < 2 || h < 2 {
		return 1280, 720
	}
	return int(w), int(h)
}
