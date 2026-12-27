package api

import (
	"errors"
	"maps"
	"net/http"
	"net/url"
	"time"

	"aerie/internal/config"
	"aerie/internal/node"
	"aerie/internal/redact"
	"aerie/internal/speech"
	"aerie/internal/workflow"
)

// appPage sends an old page address to its route in the app, keeping the query.
// Without a session it asks to sign in first and comes back, as the app's
// hash route would be lost on the way through the sign-in page.
func (a *nvrAPI) appPage(route string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if a.s.token != "" && !a.s.session(r) {
			http.Redirect(w, r, "/login?next="+url.QueryEscape(r.URL.RequestURI()), http.StatusFound)
			return
		}
		to := "/aerie/#" + route
		if r.URL.RawQuery != "" {
			to += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, to, http.StatusFound)
	}
}

func (a *nvrAPI) asset(body []byte, kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", kind)
		w.Header().Set("Cache-Control", "no-cache")
		w.Write(body)
	}
}

func (a *nvrAPI) overview(w http.ResponseWriter, _ *http.Request) { writeJSON(w, a.s.n.Overview()) }

// storageForm is what the settings page shows and sends. Secrets are only
// ever sent by the page; it is told in Has which ones are stored.
type storageForm struct {
	Type         string `json:"type"`
	Prefix       string `json:"prefix"`
	Path         string `json:"path,omitempty"`
	Endpoint     string `json:"endpoint,omitempty"`
	Region       string `json:"region,omitempty"`
	Bucket       string `json:"bucket,omitempty"`
	PathStyle    bool   `json:"path_style,omitempty"`
	AccessKey    string `json:"access_key,omitempty"`
	SecretKey    string `json:"secret_key,omitempty"`
	ClientID     string `json:"client_id,omitempty"`
	ClientSecret string `json:"client_secret,omitempty"`
	RefreshToken string `json:"refresh_token,omitempty"`
	FolderID     string `json:"folder_id,omitempty"`
	DriveID      string `json:"drive_id,omitempty"`
	Tenant       string `json:"tenant,omitempty"`
	URL          string `json:"url,omitempty"`
	Username     string `json:"username,omitempty"`
	Password     string `json:"password,omitempty"`
	ContainerURL string `json:"container_url,omitempty"`

	Has []string `json:"has,omitempty"`
}

func oauthOf(s *config.StorageConfig, kind string) *config.OAuthDrive {
	switch kind {
	case "gdrive":
		return &s.GDrive
	case "onedrive":
		return &s.OneDrive
	case "dropbox":
		return &s.Dropbox
	}
	return nil
}

// formFor describes one kind of storage as it is configured.
func formFor(s config.StorageConfig, kind string) storageForm {
	f := storageForm{Type: kind, Prefix: s.Prefix}
	has := func(name, v string) {
		if v != "" {
			f.Has = append(f.Has, name)
		}
	}
	switch kind {
	case "disk":
		f.Path = s.Disk.Path
	case "s3":
		f.Endpoint, f.Region, f.Bucket, f.PathStyle = redact.String(s.S3.Endpoint), s.S3.Region, s.S3.Bucket, s.S3.PathStyle
		has("access_key", s.S3.AccessKey)
		has("secret_key", s.S3.SecretKey)
	case "webdav":
		f.URL, f.Username = redact.String(s.WebDAV.URL), s.WebDAV.Username
		has("password", s.WebDAV.Password)
	case "azure":
		has("container_url", s.Azure.ContainerURL)
	}
	if o := oauthOf(&s, kind); o != nil {
		f.ClientID, f.FolderID, f.DriveID, f.Tenant = o.ClientID, o.FolderID, o.DriveID, o.Tenant
		has("client_secret", o.ClientSecret)
		has("refresh_token", o.RefreshToken)
	}
	return f
}

// apply lays the form over s, leaving the other kinds as they are.
func (f storageForm) apply(s config.StorageConfig) config.StorageConfig {
	s.Type, s.Prefix = f.Type, f.Prefix
	switch f.Type {
	case "disk":
		s.Disk = config.DiskConfig{Path: f.Path}
	case "s3":
		s.S3.Endpoint, s.S3.Region, s.S3.Bucket, s.S3.PathStyle = f.Endpoint, f.Region, f.Bucket, f.PathStyle
		s.S3.AccessKey, s.S3.SecretKey = f.AccessKey, f.SecretKey
	case "webdav":
		s.WebDAV = config.WebDAVConfig{URL: f.URL, Username: f.Username, Password: f.Password}
	case "azure":
		s.Azure.ContainerURL = f.ContainerURL
	}
	if o := oauthOf(&s, f.Type); o != nil {
		*o = config.OAuthDrive{ClientID: f.ClientID, ClientSecret: f.ClientSecret, RefreshToken: f.RefreshToken,
			FolderID: f.FolderID, DriveID: f.DriveID, Tenant: f.Tenant}
	}
	return s
}

type memoryForm struct {
	Min     int64   `json:"min"`
	Max     int64   `json:"max"`
	Percent float64 `json:"percent"`
	Chunk   int64   `json:"chunk"`
}

type recordingForm struct {
	Segment   float64 `json:"segment"`    // seconds
	HotWindow float64 `json:"hot_window"` // seconds
}

type filesForm struct {
	MinSize int64   `json:"min_size"`
	MaxWait float64 `json:"max_wait"` // seconds
}

type limitsForm struct {
	MaxRate     int64 `json:"max_rate"` // bytes a second, 0 = no limit
	Concurrency int   `json:"concurrency"`
}

type cameraForm struct {
	Name       string  `json:"name"`
	HotWindow  float64 `json:"hot_window"` // seconds
	MaxPending int64   `json:"max_pending"`
}

type sensitivityForm struct {
	MotionThreshold     int     `json:"motion_threshold"`
	MotionArea          int     `json:"motion_contour_area"`
	DetectionMinShare   float64 `json:"detection_min_share"`
	DetectionMinArea    int     `json:"detection_min_area"`
	FaceMinSize         int     `json:"face_min_size"`
	PeopleMinSimilarity float64 `json:"people_min_similarity"`
	FaceMergeSimilarity float64 `json:"face_merge_similarity"`
	PeopleWindowSeconds int     `json:"people_window_seconds"`
}

func (f sensitivityForm) setting() config.SensitivitySetting {
	return config.SensitivitySetting{
		MotionThreshold:     f.MotionThreshold,
		MotionArea:          f.MotionArea,
		DetectionMinShare:   f.DetectionMinShare,
		DetectionMinArea:    f.DetectionMinArea,
		FaceMinSize:         f.FaceMinSize,
		PeopleMinSimilarity: f.PeopleMinSimilarity,
		FaceMergeSimilarity: f.FaceMergeSimilarity,
		PeopleWindowSeconds: f.PeopleWindowSeconds,
	}
}

func sensitivityFormOf(s config.SensitivitySetting) sensitivityForm {
	e := s.Effective()
	return sensitivityForm{
		MotionThreshold:     e.MotionThreshold,
		MotionArea:          e.MotionArea,
		DetectionMinShare:   e.DetectionMinShare,
		DetectionMinArea:    e.DetectionMinArea,
		FaceMinSize:         e.FaceMinSize,
		PeopleMinSimilarity: e.PeopleMinSimilarity,
		FaceMergeSimilarity: e.FaceMergeSimilarity,
		PeopleWindowSeconds: e.PeopleWindowSeconds,
	}
}

type cameraUse struct {
	cameraForm
	Here            bool  `json:"here"`
	Memory          int64 `json:"memory"`
	Pending         int64 `json:"pending"`
	Segments        int   `json:"segments"`
	PendingSegments int   `json:"pending_segments"`
}

func (a *nvrAPI) putFiles(w http.ResponseWriter, r *http.Request) {
	var f filesForm
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	if !(f.MaxWait >= 0 && f.MaxWait <= 86400) {
		fail(w, http.StatusBadRequest, "Invalid length.")
		return
	}
	a.settingResult(w, a.s.n.SetFiles(config.FileSetting{MinSize: config.ByteSize(f.MinSize), MaxWait: config.Duration(f.MaxWait * float64(time.Second))}))
}

func (a *nvrAPI) putUploadLimits(w http.ResponseWriter, r *http.Request) {
	var f limitsForm
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	a.settingResult(w, a.s.n.SetUploadLimits(config.LimitSetting{MaxRate: config.ByteSize(f.MaxRate), Concurrency: f.Concurrency}))
}

func (a *nvrAPI) putCameras(w http.ResponseWriter, r *http.Request) {
	var f []cameraForm
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	set := map[string]config.CameraSetting{}
	for _, c := range f {
		if !(c.HotWindow >= 0 && c.HotWindow <= 604800) || c.MaxPending < 0 {
			fail(w, http.StatusBadRequest, "Invalid value.")
			return
		}
		set[c.Name] = config.CameraSetting{HotWindow: config.Duration(c.HotWindow * float64(time.Second)), MaxPending: config.ByteSize(c.MaxPending)}
	}
	a.settingResult(w, a.s.n.SetCameras(r.Context(), set))
}

func (a *nvrAPI) getSettings(w http.ResponseWriter, _ *http.Request) {
	n := a.s.n
	pool, m, st := n.Pool(), n.Memory(), n.Status()
	kinds := []storageForm{}
	for _, k := range []string{"gdrive", "onedrive", "dropbox", "s3", "webdav", "azure", "disk", "discard"} {
		kinds = append(kinds, formFor(pool.Storage, k))
	}
	rec := recordingForm{}
	mixed := false
	for i, name := range pool.CameraNames() {
		c := pool.Cameras[name]
		r := recordingForm{c.Segment.Duration.D().Seconds(), c.Buffer.HotWindow.D().Seconds()}
		if i == 0 {
			rec = r
		}
		mixed = mixed || r != rec
	}
	cameras := []cameraUse{}
	for _, c := range st.Cameras {
		pc, ok := pool.Cameras[c.Name]
		if !ok {
			continue
		}
		u := cameraUse{cameraForm: cameraForm{c.Name, pc.Buffer.HotWindow.D().Seconds(), int64(pc.Buffer.MaxPending)}, Here: c.Here}
		if c.Buffer != nil {
			u.Memory, u.Pending = c.Buffer.MemoryBytes, c.Buffer.PendingBytes
			u.Segments, u.PendingSegments = c.Buffer.Segments, c.Buffer.PendingCount
		}
		cameras = append(cameras, u)
	}
	rate := int64(0)
	for _, c := range n.Overview().Cameras {
		rate += c.Rate
	}
	extras := n.Extras()
	writeJSON(w, map[string]any{
		"storage": pool.Storage.Type, "kinds": kinds, "disks": n.Disks(),
		"alerts":    alertFormOf(n.Alerts()),
		"memory":    memoryForm{int64(m.Min), int64(m.Max), m.MaxPercent, int64(m.Chunk)},
		"recording": rec, "recording_mixed": mixed, "cameras": cameras,
		"files":      filesForm{int64(pool.Storage.MinFileSize), pool.Storage.MaxFileWait.D().Seconds()},
		"limits":     limitsForm{int64(pool.Storage.MaxUploadRate), pool.Storage.Concurrency},
		"system":     map[string]any{"total": st.Memory.SystemTotal, "available": st.Memory.SystemAvail, "budget": st.Memory.Budget, "used": st.Memory.Used, "rate": rate},
		"persistent": n.Persistent(), "mesh": st.Mesh != nil,
		"detection_paused": n.PausedOnBattery(),
		"extras": map[string]any{
			"enabled":          extras.EnabledOn(),
			"motion":           extras.MotionOn(),
			"detection":        extras.DetectionOn(),
			"events":           extras.EventsOn(),
			"people":           extras.PeopleOn(),
			"pause_on_battery": extras.PauseOnBatteryOn(),
			"types":            boolMap(extras.Types),
			"cameras":          boolMap(extras.Cameras),
			"groups":           groupsMap(extras.Groups),
			"sensitivity":      sensitivityFormOf(extras.Sensitivity),
		},
	})
}

// boolMap returns a map that encodes as {} rather than null when empty.
func boolMap(m map[string]bool) map[string]bool {
	if m == nil {
		return map[string]bool{}
	}
	return maps.Clone(m)
}

// groupsMap returns the camera groups with every camera list non-nil, so
// they encode as {} and [] rather than null.
func groupsMap(m map[string][]string) map[string][]string {
	out := make(map[string][]string, len(m))
	for name, cams := range m {
		out[name] = append([]string{}, cams...)
	}
	return out
}

func (a *nvrAPI) settingResult(w http.ResponseWriter, err error) {
	var bad node.BadSetting
	switch {
	case err == nil:
		writeJSON(w, map[string]any{"success": true})
	case errors.As(err, &bad):
		fail(w, http.StatusBadRequest, redact.String(bad.Error()))
	case errors.Is(err, node.ErrNotSaved):
		a.log.Error("settings cannot be saved", "err", err)
		fail(w, http.StatusInternalServerError, "This is in use now, but could not be saved and will be lost at the next restart.")
	default:
		fail(w, http.StatusInternalServerError, redact.String(err.Error()))
	}
}

// secured: these settings decide where video goes, so they need a sign in.
func (a *nvrAPI) secured(w http.ResponseWriter) bool {
	if a.s.token == "" {
		fail(w, http.StatusForbidden, "Set api.token to change settings here.")
		return false
	}
	return true
}

func (a *nvrAPI) putStorage(w http.ResponseWriter, r *http.Request) {
	var f storageForm
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	if f.Type == "http" {
		fail(w, http.StatusBadRequest, "HTTP storage can only be set in the configuration file.")
		return
	}
	a.settingResult(w, a.s.n.SetStorage(r.Context(), f.apply(a.s.n.Pool().Storage)))
}

func (a *nvrAPI) putMemory(w http.ResponseWriter, r *http.Request) {
	var f memoryForm
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	if f.Min < 0 || f.Max < 0 || f.Chunk < 0 {
		fail(w, http.StatusBadRequest, "Sizes must not be negative.")
		return
	}
	a.settingResult(w, a.s.n.SetMemory(r.Context(), config.MemorySettings{Min: config.ByteSize(f.Min), Max: config.ByteSize(f.Max),
		MaxPercent: f.Percent, Chunk: config.ByteSize(f.Chunk)}))
}

func (a *nvrAPI) putRecording(w http.ResponseWriter, r *http.Request) {
	var f recordingForm
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	if !(f.Segment >= 0 && f.Segment <= 3600) || !(f.HotWindow >= 0 && f.HotWindow <= 604800) {
		fail(w, http.StatusBadRequest, "Invalid length.")
		return
	}
	length := func(s float64) config.Duration { return config.Duration(s * float64(time.Second)) }
	a.settingResult(w, a.s.n.SetRecording(config.RecordingSetting{Segment: length(f.Segment), HotWindow: length(f.HotWindow)}))
}

// putExtras switches optional work off or on, to save CPU. The master
// detection switch, the people counter, per-type and per-camera maps, the
// camera groups and the sensitivity block are optional so older clients that
// only send motion, detection and events keep working; an omitted sensitivity
// block means the defaults and omitted groups mean no groups.
func (a *nvrAPI) putExtras(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Enabled     *bool               `json:"enabled"`
		Motion      *bool               `json:"motion"`
		Detection   *bool               `json:"detection"`
		Events      *bool               `json:"events"`
		People      *bool               `json:"people"`
		OnBattery   *bool               `json:"pause_on_battery"`
		Types       map[string]bool     `json:"types"`
		Cameras     map[string]bool     `json:"cameras"`
		Groups      map[string][]string `json:"groups"`
		Sensitivity *sensitivityForm    `json:"sensitivity"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	sens := config.SensitivitySetting{}
	if f.Sensitivity != nil {
		sens = f.Sensitivity.setting()
	}
	a.settingResult(w, a.s.n.SetExtras(config.ExtraSetting{Enabled: f.Enabled, Motion: f.Motion,
		Detection: f.Detection, Events: f.Events, People: f.People, PauseOnBattery: f.OnBattery, Types: f.Types, Cameras: f.Cameras,
		Groups: f.Groups, Sensitivity: sens}))
}

func (a *nvrAPI) getDiscovery(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, a.s.n.Discovery())
}

func (a *nvrAPI) addCamera(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Name string `json:"name"`
		URL  string `json:"url"`
		Like string `json:"like"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	a.settingResult(w, a.s.n.AddManualCamera(f.Name, f.URL, f.Like))
}

func (a *nvrAPI) renameCamera(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Name  string `json:"name"`
		Audio *bool  `json:"audio"`
		Sound *struct {
			Enabled bool `json:"enabled"`
			Level   int  `json:"level"`
		} `json:"sound_detection"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	if f.Audio != nil {
		a.settingResult(w, a.s.n.SetCameraAudio(r.PathValue("name"), *f.Audio))
		return
	}
	if f.Sound != nil {
		a.settingResult(w, a.s.n.SetSoundDetection(r.PathValue("name"), config.SoundDetection{Enabled: f.Sound.Enabled, Level: f.Sound.Level}))
		return
	}
	a.settingResult(w, a.s.n.RenameCamera(r.PathValue("name"), f.Name))
}

func (a *nvrAPI) postDiscovery(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Action string `json:"action"` // scan, auto, add or remove
		On     bool   `json:"on"`
		Camera string `json:"camera"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	var err error
	switch f.Action {
	case "scan":
		a.s.n.ScanCameras()
	case "auto":
		err = a.s.n.SetAutoDiscovery(f.On)
	case "add":
		err = a.s.n.AddCamera(f.Camera)
	case "remove":
		err = a.s.n.RemoveCamera(f.Camera)
	default:
		fail(w, http.StatusBadRequest, "Unknown action.")
		return
	}
	a.settingResult(w, err)
}

// getONVIF tells whether a camera accepts the ONVIF login.
func (a *nvrAPI) getONVIF(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, map[string]any{"supported": a.s.n.ONVIFWorks(r.Context(), r.PathValue("camera"))})
}

// getPTZ tells whether a camera can be moved, and if not why.
func (a *nvrAPI) getPTZ(w http.ResponseWriter, r *http.Request) {
	if err := a.s.n.CanMove(r.Context(), r.PathValue("camera")); err != nil {
		writeJSON(w, map[string]any{"available": false, "reason": err.Error()})
		return
	}
	writeJSON(w, map[string]any{"available": true})
}

func (a *nvrAPI) postPTZ(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Pan  float64 `json:"pan"`
		Tilt float64 `json:"tilt"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	a.settingResult(w, a.s.n.MoveCamera(r.Context(), r.PathValue("camera"), f.Pan, f.Tilt))
}

// getSay tells whether text can be spoken through cameras.
func (a *nvrAPI) getSay(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]any{"available": a.s.n.CanSpeak(), "voices": speech.Voices, "max_length": speech.MaxText})
}

func (a *nvrAPI) postSay(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Text  string `json:"text"`
		Voice string `json:"voice"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	a.settingResult(w, a.s.n.Say(r.Context(), r.PathValue("camera"), f.Text, f.Voice))
}

func (a *nvrAPI) getWorkflows(w http.ResponseWriter, _ *http.Request) {
	// Webhook URLs can hold keys, so reading them needs the token too.
	if !a.secured(w) {
		return
	}
	list, runs := a.s.n.Workflows()
	writeJSON(w, map[string]any{"workflows": list, "runs": runs})
}

func (a *nvrAPI) putWorkflows(w http.ResponseWriter, r *http.Request) {
	var f struct {
		Workflows []workflow.Workflow `json:"workflows"`
	}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	a.settingResult(w, a.s.n.SetWorkflows(f.Workflows))
}

func (a *nvrAPI) testWorkflow(w http.ResponseWriter, r *http.Request) {
	var f struct{}
	if !a.secured(w) || !a.readJSON(w, r, &f) {
		return
	}
	a.settingResult(w, a.s.n.TestWorkflow(r.PathValue("id")))
}
