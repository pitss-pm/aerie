// Package config holds Aerie's configuration.
//
// The configuration is split in two:
//
//   - node-local settings (node, memory, mesh, api) that describe the device
//     the process runs on, and
//   - the pool (storage + cameras), which is shared by every node of a mesh.
//     A node that sees a peer with a newer pool version fetches it over the
//     mesh and applies it in memory, so the pool can be edited on any device.
//
// String values may reference environment variables with
// {AERIE_NAME} placeholders, which keeps secrets out of the file.
package config

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"aerie/internal/hwaccel"
)

// Config is the whole configuration of one node.
type Config struct {
	Node      NodeConfig      `yaml:"node"`
	Memory    MemoryConfig    `yaml:"memory"`
	Mesh      MeshConfig      `yaml:"mesh"`
	API       APIConfig       `yaml:"api"`
	NVR       NVRConfig       `yaml:"nvr"`
	Discovery DiscoveryConfig `yaml:"discovery"`
	Pool      PoolConfig      `yaml:"pool"`
	Alerts    AlertConfig     `yaml:"alerts,omitempty"`

	// Saved is what came from node.settings_file, and FileStorage the
	// storage before that was applied.
	Saved       Settings      `yaml:"-"`
	FileStorage StorageConfig `yaml:"-"`
	// FileAlerts is alerts as the configuration file has it.
	FileAlerts AlertConfig `yaml:"-"`
	// FileCameras are the cameras as the configuration file has them.
	FileCameras map[string]CameraConfig `yaml:"-"`
	// SourcePath is the file the configuration was read from, when it came
	// from a writable path rather than stdin or a URL. It is where the UI's
	// "update the YAML" writes the current configuration back.
	SourcePath string `yaml:"-"`
}

// NodeConfig describes this device.
type NodeConfig struct {
	// ID identifies the node in the mesh. Defaults to the hostname.
	ID string `yaml:"id"`
	// Labels are matched against a camera's placement.labels.
	Labels []string `yaml:"labels"`
	// Weight is the share of cameras this node should take relative to its
	// peers. 0 means automatic, derived from the memory budget.
	Weight float64 `yaml:"weight"`
	// MaxCameras caps how many cameras this node takes. 0 means no cap.
	MaxCameras int `yaml:"max_cameras"`
	// FFmpegPath is the ffmpeg binary used by cameras with source: ffmpeg.
	FFmpegPath string `yaml:"ffmpeg_path"`
	// GPU is the graphics card ffmpeg uses for cameras that do not choose one
	// themselves: off (the default), auto, nvidia, amd or intel. When it does
	// not work the CPU is used.
	GPU string `yaml:"gpu,omitempty"`
	// ShutdownTimeout bounds how long a stopping node keeps uploading what is
	// still buffered.
	ShutdownTimeout Duration `yaml:"shutdown_timeout"`
	// DNS is a resolver (host:port) for platforms without /etc/resolv.conf,
	// such as Android builds without cgo.
	DNS string `yaml:"dns"`
	// Disks are the folders that the UI may choose for local recordings.
	Disks []string `yaml:"disks,omitempty"`
	// SettingsFile keeps what is changed in the UI, such as the storage to
	// use. Without it such changes last until the node restarts.
	SettingsFile string `yaml:"settings_file,omitempty"`
	// PoolFile keeps the mesh's cameras and storage, encrypted with the mesh
	// secret, so that this node can carry on alone after a restart.
	PoolFile string `yaml:"pool_file,omitempty"`
	// Detector is this node's object detector. Without one, events are of
	// motion only.
	Detector DetectorConfig `yaml:"detector,omitempty"`
}

// DetectorConfig is where this node's objects are recognised.
type DetectorConfig struct {
	// URL of detector/detector.py, for example http://127.0.0.1:5090.
	URL string `yaml:"url,omitempty"`
	// Labels are the objects looked for; a camera's detection.labels wins.
	Labels []string `yaml:"labels,omitempty"`
	// MinScore is the least score a detection is followed with, and Threshold
	// the score an object must reach to become an event, as in Frigate.
	MinScore  float64 `yaml:"min_score,omitempty"`
	Threshold float64 `yaml:"threshold,omitempty"`
	// SamePerson is how alike, up to 1, two cameras' pictures of people must
	// be to count as one person. Lower merges more readily.
	SamePerson float64 `yaml:"same_person,omitempty"`
}

// DefaultNodeID replaces the hostname as default node id (set by the
// Android binding, where every device is called "localhost").
var DefaultNodeID string

// MemoryConfig controls how much RAM the video buffer may use.
//
// The budget is recomputed every poll_interval as
//
//	clamp((available + buffered - reserve) * max_percent/100, min, max)
//
// where available is what the OS (or the container's cgroup) reports as
// available. min is a floor that the user sets: the buffer is always allowed
// to grow to at least that much.
type MemoryConfig struct {
	Min          ByteSize `yaml:"min"`
	Max          ByteSize `yaml:"max"`
	MaxPercent   float64  `yaml:"max_percent"`
	Reserve      ByteSize `yaml:"reserve"`
	PollInterval Duration `yaml:"poll_interval"`
	// StrictMin makes start-up fail when the system cannot provide min.
	StrictMin bool `yaml:"strict_min"`
	// Chunk is how much memory a recording grows by.
	Chunk ByteSize `yaml:"chunk,omitempty"`
}

// MeshConfig controls the decentralised camera sharing between devices.
type MeshConfig struct {
	Enabled bool `yaml:"enabled"`
	// Secret authenticates (HMAC) mesh messages and encrypts the pool when it
	// is shared between nodes. Every node of a mesh needs the same secret.
	Secret string `yaml:"secret"`
	// Bind is the UDP address used for heartbeats.
	Bind string `yaml:"bind"`
	// Multicast is the group used for discovery. Empty disables multicast.
	Multicast string `yaml:"multicast"`
	// Interface restricts multicast to one network interface.
	Interface string `yaml:"interface"`
	// Peers are static unicast addresses (host:port), for networks that
	// drop multicast.
	Peers             []string `yaml:"peers"`
	HeartbeatInterval Duration `yaml:"heartbeat_interval"`
	// FailureTimeout is how long a silent node is still considered alive.
	FailureTimeout Duration `yaml:"failure_timeout"`
	// JoinGrace is how long a node must be seen before it takes cameras,
	// which keeps the views of all nodes in step when nodes come and go.
	JoinGrace Duration `yaml:"join_grace"`
	// HandoffTimeout is how long the previous owner of a camera keeps
	// streaming while the new owner connects.
	HandoffTimeout Duration `yaml:"handoff_timeout"`
	// AdvertiseAPI is the API address peers use to fetch the pool. Defaults
	// to the source IP of heartbeats and the port of api.listen.
	AdvertiseAPI string `yaml:"advertise_api"`
	// BatteryLowPercent: below this level and not charging, the node asks its
	// peers to take its cameras.
	BatteryLowPercent int `yaml:"battery_low_percent"`
}

// APIConfig controls the HTTP API.
type APIConfig struct {
	// Listen address, e.g. ":5080". Empty disables the API (and pool sync).
	Listen string `yaml:"listen"`
	// Token, when set, is required as "Authorization: Bearer <token>" on
	// every endpoint except /api/health.
	Token string `yaml:"token"`
	// TLSListen also serves HTTPS, e.g. ":5443", which browsers need before a
	// page may use the microphone. Without TLSCert and TLSKey a certificate is
	// made and kept beside node.settings_file.
	TLSListen string `yaml:"tls_listen,omitempty"`
	TLSCert   string `yaml:"tls_cert,omitempty"`
	TLSKey    string `yaml:"tls_key,omitempty"`
}

// DiscoveryConfig looks for more cameras like the configured ones.
type DiscoveryConfig struct {
	// Auto adds what is found and keeps looking. The UI can change it.
	Auto     bool     `yaml:"auto"`
	Interval Duration `yaml:"interval,omitempty"`
	// Networks adds subnets (CIDR, /22 or smaller) to those of the cameras.
	Networks []string `yaml:"networks,omitempty"`
	// ONVIF is the account of cameras that stream at an address of their own:
	// they are asked for it with this login.
	ONVIF struct {
		Username string `yaml:"username,omitempty"`
		Password string `yaml:"password,omitempty"`
	} `yaml:"onvif,omitempty"`
}

// NVRConfig turns on the extended NVR API and the optional static web UI.
type NVRConfig struct {
	// Config is the path to an NVR config.yml. Its cameras fill the pool when the
	// pool lists none.
	Config string `yaml:"config"`
	// UIDir is a directory with a built static web UI, served at /.
	UIDir string `yaml:"ui_dir"`
}

// PoolConfig is the configuration shared by all nodes of a mesh.
type PoolConfig struct {
	// Version orders pool edits: nodes adopt the highest version they see.
	Version int64                   `yaml:"version"`
	Storage StorageConfig           `yaml:"storage"`
	Cameras map[string]CameraConfig `yaml:"cameras"`
}

// StorageConfig describes where segments are uploaded.
type StorageConfig struct {
	// Type is s3, gdrive, onedrive, dropbox, webdav, azure, http, disk or discard.
	Type string `yaml:"type"`
	// Prefix is prepended to every object key.
	Prefix string   `yaml:"prefix"`
	S3     S3Config `yaml:"s3"`
	HTTP   HTTPSink `yaml:"http"`
	// GDrive, OneDrive and Dropbox authenticate with an OAuth refresh token.
	GDrive   OAuthDrive   `yaml:"gdrive,omitempty"`
	OneDrive OAuthDrive   `yaml:"onedrive,omitempty"`
	Dropbox  OAuthDrive   `yaml:"dropbox,omitempty"`
	WebDAV   WebDAVConfig `yaml:"webdav,omitempty"`
	Azure    AzureConfig  `yaml:"azure,omitempty"`
	Disk     DiskConfig   `yaml:"disk,omitempty"`
	// Concurrency is the number of parallel uploads.
	Concurrency int `yaml:"concurrency"`
	// MaxUploadRate caps what all uploads of a node send together, in bytes a
	// second. 0 = no limit. A local disk is not limited.
	MaxUploadRate ByteSize `yaml:"max_upload_rate,omitempty"`
	Timeout       Duration `yaml:"timeout"`
	// MaxBackoff caps the delay between retries of a failed upload. Failed
	// segments stay in memory and are retried until they are evicted.
	MaxBackoff Duration        `yaml:"max_backoff"`
	Retention  RetentionConfig `yaml:"retention,omitempty"`
	// MinFileSize joins a camera's segments into files of at least this size.
	// 0 uploads each segment by itself. MaxFileWait is how long to wait for
	// that much video before uploading what there is.
	MinFileSize ByteSize `yaml:"min_file_size,omitempty"`
	MaxFileWait Duration `yaml:"max_file_wait,omitempty"`
}

// RetentionConfig deletes old video from storage, oldest first. Deletion is
// permanent, so nothing happens until Enabled is set. Only storage that Aerie
// can list supports it: s3 and gdrive.
type RetentionConfig struct {
	Enabled bool `yaml:"enabled"`
	// Days to keep video, unless the camera sets retain_days. 0 = no limit.
	Days float64 `yaml:"days"`
	// MaxSize caps the video kept in storage. 0 = no limit.
	MaxSize ByteSize `yaml:"max_size"`
	// MinFree keeps this much of the account's quota free, where the
	// storage reports one (gdrive). 0 = not checked.
	MinFree ByteSize `yaml:"min_free"`
	// QuietDays is the shorter time to keep video in which no motion was
	// seen. Video that was not checked for motion is not affected. 0 = off.
	QuietDays float64 `yaml:"quiet_days,omitempty"`
}

// S3Config works with AWS S3 and S3 compatible services (MinIO, Cloudflare R2,
// Backblaze B2, Wasabi, Google Cloud Storage with HMAC keys, ...).
type S3Config struct {
	Endpoint  string `yaml:"endpoint"`
	Region    string `yaml:"region"`
	Bucket    string `yaml:"bucket"`
	AccessKey string `yaml:"access_key"`
	SecretKey string `yaml:"secret_key"`
	// Insecure uses plain HTTP to reach the endpoint.
	Insecure bool `yaml:"insecure"`
	// PathStyle forces path-style bucket addressing.
	PathStyle bool `yaml:"path_style"`
}

// HTTPSink uploads with an HTTP request per segment, e.g. to a WebDAV share,
// a pre-signed URL service or a custom ingest endpoint.
type HTTPSink struct {
	// URL with a {key} placeholder, e.g. https://dav.example.com/cams/{key}
	URL     string            `yaml:"url"`
	Method  string            `yaml:"method"`
	Headers map[string]string `yaml:"headers"`
}

// OAuthDrive is a consumer or business cloud drive. Aerie never writes to
// disk, so a refresh token that the provider rotates is kept in memory only:
// after a restart the one in the configuration is used again.
type OAuthDrive struct {
	ClientID string `yaml:"client_id"`
	// ClientSecret is empty for public clients.
	ClientSecret string `yaml:"client_secret"`
	RefreshToken string `yaml:"refresh_token"`
	// FolderID is the Google Drive folder to upload into (default: My Drive).
	FolderID string `yaml:"folder_id,omitempty"`
	// DriveID selects a OneDrive or SharePoint drive (default: the user's).
	DriveID string `yaml:"drive_id,omitempty"`
	// Tenant is the Microsoft identity tenant (default: common).
	Tenant string `yaml:"tenant,omitempty"`
}

// WebDAVConfig uploads to Nextcloud, ownCloud, a NAS or any WebDAV server.
type WebDAVConfig struct {
	// URL of an existing collection to upload into.
	URL      string `yaml:"url"`
	Username string `yaml:"username"`
	Password string `yaml:"password"`
}

// DiskConfig keeps recordings in a folder of this machine. It is the one
// storage for which Aerie writes to a disk.
type DiskConfig struct {
	Path string `yaml:"path"`
	// ID, when set, must match the one in the folder. It is set by the UI, so
	// that a disk which is not mounted is noticed instead of filling up the
	// one below it.
	ID string `yaml:"id,omitempty"`
}

// CanManage tells whether recordings in this storage can be listed, played
// and deleted.
func (s StorageConfig) CanManage() bool {
	return s.Type == "s3" || s.Type == "gdrive" || s.Type == "disk"
}

// secrets lists the fields that are never shown.
func (s *StorageConfig) secrets() []*string {
	out := []*string{&s.S3.AccessKey, &s.S3.SecretKey, &s.WebDAV.Password, &s.Azure.ContainerURL}
	for _, o := range []*OAuthDrive{&s.GDrive, &s.OneDrive, &s.Dropbox} {
		out = append(out, &o.ClientSecret, &o.RefreshToken)
	}
	return out
}

// FillSecrets copies the secrets that s leaves empty from old.
func (s *StorageConfig) FillSecrets(old StorageConfig) {
	from := old.secrets()
	for i, p := range s.secrets() {
		if *p == "" {
			*p = *from[i]
		}
	}
	if len(s.HTTP.Headers) == 0 {
		s.HTTP.Headers = old.HTTP.Headers
	}
}

// DropSecrets empties the secrets that are the same in old.
func (s *StorageConfig) DropSecrets(old StorageConfig) {
	from := old.secrets()
	for i, p := range s.secrets() {
		if *p == *from[i] {
			*p = ""
		}
	}
	if maps.Equal(s.HTTP.Headers, old.HTTP.Headers) {
		s.HTTP.Headers = nil
	}
}

// MaxUploadConcurrency is the most uploads a node runs at once.
const MaxUploadConcurrency = 64

// MinUploadRate is the lowest upload speed limit: below this nothing useful
// reaches storage.
const MinUploadRate = 64 << 10

// ValidUploadRate checks max_upload_rate.
func ValidUploadRate(rate ByteSize) error {
	if rate != 0 && rate < MinUploadRate {
		return errors.New("max_upload_rate must be 0 (no limit) or at least 64KiB")
	}
	return nil
}

// ValidFiles checks min_file_size and max_file_wait.
func ValidFiles(smallest ByteSize, wait Duration) error {
	if smallest < 0 || smallest > 256<<20 {
		return errors.New("min_file_size must be at most 256MiB")
	}
	if w := wait.D(); w < 5*time.Second || w > time.Hour {
		return errors.New("max_file_wait must be 5s to 1h")
	}
	return nil
}

// AzureConfig uploads to Azure Blob Storage.
type AzureConfig struct {
	// ContainerURL is the container's SAS URL, with create and write rights.
	ContainerURL string `yaml:"container_url"`
}

// CameraConfig describes one camera of the pool.
type CameraConfig struct {
	Enabled *bool `yaml:"enabled"`
	// URL of the stream to record. rtsp:// and rtsps:// URLs are read
	// natively by default; anything ffmpeg can open works with source: ffmpeg.
	URL string `yaml:"url"`
	// Source is auto, rtsp or ffmpeg. auto uses rtsp for rtsp(s) URLs and
	// ffmpeg otherwise.
	Source string       `yaml:"source"`
	FFmpeg FFmpegConfig `yaml:"ffmpeg"`
	RTSP   RTSPConfig   `yaml:"rtsp"`
	// Audio keeps the audio track (AAC from rtsp, see ffmpeg presets).
	Audio bool `yaml:"audio"`
	// SoundDetection makes events of loud sounds, from RTSP cameras with
	// G.711 sound. It is off unless enabled.
	SoundDetection SoundDetection `yaml:"sound_detection,omitempty"`
	Segment        SegmentConfig  `yaml:"segment"`
	Buffer         BufferConfig   `yaml:"buffer"`
	// Upload sends segments to storage. When false the camera is kept in
	// memory only (live view and the hot window), and nothing leaves the node.
	Upload *bool `yaml:"upload"`
	// RetainDays overrides storage.retention.days. 0 = use that.
	RetainDays float64 `yaml:"retain_days,omitempty"`
	// GPU overrides node.gpu for this camera.
	GPU       string          `yaml:"gpu,omitempty"`
	Motion    MotionConfig    `yaml:"motion,omitempty"`
	Detection DetectionConfig `yaml:"detection,omitempty"`
	Placement PlacementConfig `yaml:"placement"`
}

// MotionConfig sets up motion detection, which needs ffmpeg. The names and
// defaults are the standard ones.
type MotionConfig struct {
	Enabled *bool `yaml:"enabled,omitempty"`
	// FPS, Width and Height are what the camera is analysed at (the
	// detect section of the config).
	FPS    int `yaml:"fps,omitempty"`
	Width  int `yaml:"width,omitempty"`
	Height int `yaml:"height,omitempty"`
	// Threshold is how much a pixel must change, 1 to 255.
	Threshold int `yaml:"threshold,omitempty"`
	// ContourArea is how big a change must be, in pixels at FrameHeight.
	ContourArea int `yaml:"contour_area,omitempty"`
	// LightningThreshold is the share of the picture above which a change is
	// taken for lightning or a switch to night vision.
	LightningThreshold float64 `yaml:"lightning_threshold,omitempty"`
	ImproveContrast    *bool   `yaml:"improve_contrast,omitempty"`
	FrameAlpha         float64 `yaml:"frame_alpha,omitempty"`
	FrameHeight        int     `yaml:"frame_height,omitempty"`
	// Mask lists polygons to ignore, as "x,y,x,y,..." in fractions.
	Mask []string `yaml:"mask,omitempty"`
	// OffDelay is how long motion is reported after it ended.
	OffDelay Duration `yaml:"off_delay,omitempty"`
}

// On reports whether motion is to be detected.
func (m MotionConfig) On() bool { return m.Enabled != nil && *m.Enabled }

// ApplyDefaults fills in what is not set.
func (m *MotionConfig) ApplyDefaults() {
	def := func(v *int, d int) {
		if *v == 0 {
			*v = d
		}
	}
	def(&m.FPS, 5)
	def(&m.Width, 1280)
	def(&m.Height, 720)
	def(&m.Threshold, 30)
	def(&m.ContourArea, 10)
	def(&m.FrameHeight, 100)
	if m.LightningThreshold == 0 {
		m.LightningThreshold = 0.8
	}
	if m.FrameAlpha == 0 {
		m.FrameAlpha = 0.01
	}
	// Adaptive contrast stretch can turn slow exposure drift on a static
	// scene into steady false motion. Keep it off unless explicitly enabled.
	if m.ImproveContrast == nil {
		off := false
		m.ImproveContrast = &off
	}
	if m.OffDelay == 0 {
		m.OffDelay = Duration(30 * time.Second)
	}
}

// DetectionConfig follows what motion finds and keeps it as events. Without a
// model the motion boxes are the objects, so it costs almost nothing; a model
// is the costly part.
type DetectionConfig struct {
	Enabled *bool `yaml:"enabled,omitempty"`
	// Events keeps what was found as events in memory, for the API and the UI.
	Events *bool `yaml:"events,omitempty"`
	// Threshold is the least score a detection needs.
	Threshold float64 `yaml:"threshold,omitempty"`
	// Labels keeps only these labels; empty keeps all of them.
	Labels []string `yaml:"labels,omitempty"`
	// MinArea is the smallest box kept, in pixels of the analysed picture.
	MinArea int `yaml:"min_area,omitempty"`
	// Keep is how many events are held, and Retain how long.
	Keep   int      `yaml:"keep,omitempty"`
	Retain Duration `yaml:"retain,omitempty"`
}

// On tells whether objects are looked for. It is on unless switched off.
func (d DetectionConfig) On() bool { return d.Enabled == nil || *d.Enabled }

// EventsOn tells whether what was found is kept as events.
func (d DetectionConfig) EventsOn() bool { return d.Events == nil || *d.Events }

// ApplyDefaults fills unset values.
func (d *DetectionConfig) ApplyDefaults() {
	if d.Threshold == 0 {
		d.Threshold = 0.2
	}
	if d.Keep == 0 {
		d.Keep = 500
	}
	if d.Retain == 0 {
		d.Retain = Duration(24 * time.Hour)
	}
}

func (d DetectionConfig) validate() error {
	switch {
	case d.Threshold < 0 || d.Threshold > 1:
		return errors.New("detection.threshold must be 0 to 1")
	case d.MinArea < 0:
		return errors.New("detection.min_area must not be negative")
	case d.Keep < 0:
		return errors.New("detection.keep must not be negative")
	case d.Retain < 0:
		return errors.New("detection.retain must not be negative")
	}
	return nil
}

func (m MotionConfig) validate() error {
	in := func(v, lo, hi int) bool { return v >= lo && v <= hi }
	switch {
	case !in(m.FPS, 1, 30):
		return errors.New("motion.fps must be 1 to 30")
	case !in(m.Width, 16, 4096) || !in(m.Height, 16, 4096) || m.Width%2 != 0 || m.Height%2 != 0:
		return errors.New("motion.width and height must be even and 16 to 4096")
	case !in(m.Threshold, 1, 255):
		return errors.New("motion.threshold must be 1 to 255")
	case !in(m.FrameHeight, 10, m.Height):
		return errors.New("motion.frame_height must be 10 up to the height")
	case m.ContourArea < 0:
		return errors.New("motion.contour_area must not be negative")
	case m.LightningThreshold < 0.3 || m.LightningThreshold > 1:
		return errors.New("motion.lightning_threshold must be 0.3 to 1")
	case m.FrameAlpha <= 0 || m.FrameAlpha > 1:
		return errors.New("motion.frame_alpha must be above 0, up to 1")
	}
	return nil
}

// FFmpegConfig is the ffmpeg section of an NVR config.
type FFmpegConfig struct {
	GlobalArgs StringOrList `yaml:"global_args"`
	InputArgs  StringOrList `yaml:"input_args"`
	OutputArgs StringOrList `yaml:"output_args"`
	// Inputs is accepted in the standard NVR format: the input with the
	// "record" role (or the first one) is used when url is empty.
	Inputs []FFmpegInput `yaml:"inputs"`
}

// FFmpegInput describes one ffmpeg input.
type FFmpegInput struct {
	Path      string       `yaml:"path"`
	Roles     []string     `yaml:"roles"`
	InputArgs StringOrList `yaml:"input_args"`
}

// RTSPConfig tunes the native RTSP reader.
type RTSPConfig struct {
	// Transport is tcp (default), udp or auto.
	Transport string `yaml:"transport"`
}

// SoundDetection is when a sound becomes an event.
type SoundDetection struct {
	Enabled bool `yaml:"enabled,omitempty"`
	// Level is how loud it must be, 1 to 100: 0 dB of full scale is 100 and
	// -60 dB is 0. 0 means DefaultSoundLevel.
	Level int `yaml:"level,omitempty"`
}

// DefaultSoundLevel is about -24 dB: a raised voice or a bark close by.
const DefaultSoundLevel = 60

// Trigger is the level that starts an event.
func (s SoundDetection) Trigger() int {
	if s.Level <= 0 {
		return DefaultSoundLevel
	}
	return min(s.Level, 100)
}

// SegmentConfig controls how the stream is cut. Segments are always cut on
// a keyframe once Duration has elapsed, or forced at MaxDuration.
type SegmentConfig struct {
	Duration    Duration `yaml:"duration"`
	MaxDuration Duration `yaml:"max_duration"`
}

// BufferConfig controls what of a camera is kept in memory.
type BufferConfig struct {
	// HotWindow keeps this much of the most recent video in memory after it
	// is uploaded, for live view and instant replay through the API. It
	// shrinks first when memory runs short. 0 frees segments once uploaded.
	HotWindow Duration `yaml:"hot_window"`
	// MaxPending caps the not-yet-uploaded video held for this camera while
	// storage is slow or unreachable. 0 means only the global budget applies.
	MaxPending ByteSize `yaml:"max_pending"`
	// Priority orders cameras under memory pressure and in the upload
	// queue: higher priority cameras are evicted last and uploaded first.
	Priority int `yaml:"priority"`
}

// PlacementConfig constrains which nodes may stream the camera.
type PlacementConfig struct {
	// Labels the node must all have.
	Labels []string `yaml:"labels"`
	// Cost is the relative load of the camera (default 1). A 4K camera
	// might be 4.
	Cost float64 `yaml:"cost"`
}

// StringOrList accepts a shell-like string or a YAML list.
type StringOrList []string

func (s *StringOrList) UnmarshalYAML(n *yaml.Node) error {
	if n.Kind == yaml.SequenceNode {
		var l []string
		if err := n.Decode(&l); err != nil {
			return err
		}
		*s = l
		return nil
	}
	var v string
	if err := n.Decode(&v); err != nil {
		return err
	}
	*s = strings.Fields(v)
	return nil
}

// IsEnabled reports whether the camera should be recorded.
func (c CameraConfig) IsEnabled() bool { return c.Enabled == nil || *c.Enabled }

// UploadEnabled reports whether segments go to storage.
func (c CameraConfig) UploadEnabled() bool { return c.Upload == nil || *c.Upload }

// EffectiveSource resolves "auto".
func (c CameraConfig) EffectiveSource() string {
	if c.Source != "" && c.Source != "auto" {
		return c.Source
	}
	if u, err := url.Parse(c.URL); err == nil && (u.Scheme == "rtsp" || u.Scheme == "rtsps") && len(c.FFmpeg.InputArgs) == 0 {
		return "rtsp"
	}
	return "ffmpeg"
}

var envRef = regexp.MustCompile(`\{(AERIE_[A-Z0-9_]+)\}`)

// ExpandEnv replaces {AERIE_NAME} placeholders with environment variables.
// Unknown variables are an error so that a typo never reaches a camera URL.
func ExpandEnv(raw string) (string, error) {
	var missing []string
	out := envRef.ReplaceAllStringFunc(raw, func(m string) string {
		name := m[1 : len(m)-1]
		v, ok := os.LookupEnv(name)
		if !ok {
			missing = append(missing, name)
			return m
		}
		return v
	})
	if len(missing) > 0 {
		return "", fmt.Errorf("undefined environment variables: %s", strings.Join(missing, ", "))
	}
	return out, nil
}

// decode parses YAML, expands {AERIE_*} in scalar values (not in
// comments), and decodes into v, rejecting unknown keys.
func decode(data []byte, v any) error {
	var root yaml.Node
	if err := yaml.Unmarshal(data, &root); err != nil {
		return err
	}
	if root.Kind == 0 {
		return nil // empty document
	}
	var errs []error
	var walk func(n *yaml.Node)
	walk = func(n *yaml.Node) {
		if n.Kind == yaml.ScalarNode {
			out, err := ExpandEnv(n.Value)
			if err != nil {
				errs = append(errs, fmt.Errorf("line %d: %w", n.Line, err))
			}
			n.Value = out
		}
		for _, c := range n.Content {
			walk(c)
		}
	}
	walk(&root)
	if err := errors.Join(errs...); err != nil {
		return err
	}
	// Re-encode so the strict decoder can report unknown fields.
	b, err := yaml.Marshal(&root)
	if err != nil {
		return err
	}
	dec := yaml.NewDecoder(bytes.NewReader(b))
	dec.KnownFields(true)
	if err := dec.Decode(v); err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return nil
}

// Parse parses, defaults and validates a YAML configuration.
func Parse(data []byte) (*Config, error) {
	var c Config
	if err := decode(data, &c); err != nil {
		return nil, fmt.Errorf("parse config: %w", err)
	}
	c.ApplyDefaults()
	if err := c.Validate(); err != nil {
		return nil, err
	}
	return &c, nil
}

// ParsePool parses a pool document (the value of the pool key).
func ParsePool(data []byte) (*PoolConfig, error) {
	var p PoolConfig
	if err := decode(data, &p); err != nil {
		return nil, fmt.Errorf("parse pool: %w", err)
	}
	p.ApplyDefaults()
	if err := p.Validate(); err != nil {
		return nil, err
	}
	return &p, nil
}

// ApplyDefaults fills unset values.
func (c *Config) ApplyDefaults() {
	if c.Node.ID == "" && DefaultNodeID != "" {
		c.Node.ID = DefaultNodeID
	}
	if c.Node.ID == "" {
		h, _ := os.Hostname()
		if h == "" {
			h = "node"
		}
		c.Node.ID = h
	}
	if c.Node.FFmpegPath == "" {
		c.Node.FFmpegPath = "ffmpeg"
	}
	if c.Node.ShutdownTimeout == 0 {
		c.Node.ShutdownTimeout = Duration(20 * time.Second)
	}
	m := &c.Memory
	if m.Min == 0 {
		m.Min = 64 << 20
	}
	if m.MaxPercent == 0 {
		m.MaxPercent = 50
	}
	if m.Reserve == 0 {
		m.Reserve = 256 << 20
	}
	if m.Chunk == 0 {
		m.Chunk = 64 << 10
	}
	if m.PollInterval == 0 {
		m.PollInterval = Duration(5 * time.Second)
	}
	if c.Discovery.Interval == 0 {
		c.Discovery.Interval = Duration(5 * time.Minute)
	}
	if d := &c.Node.Detector; d.URL != "" {
		if len(d.Labels) == 0 {
			d.Labels = []string{"person", "bicycle", "car", "motorcycle", "dog", "cat"}
		}
		if d.MinScore == 0 {
			d.MinScore = 0.5
		}
		if d.Threshold == 0 {
			d.Threshold = 0.7
		}
		if d.SamePerson == 0 {
			d.SamePerson = 0.6
		}
	}
	ms := &c.Mesh
	if ms.Bind == "" {
		ms.Bind = ":7946"
	}
	if ms.Multicast == "" {
		ms.Multicast = "239.255.77.77:7946"
	} else if ms.Multicast == "off" || ms.Multicast == "none" {
		ms.Multicast = ""
	}
	if ms.HeartbeatInterval == 0 {
		ms.HeartbeatInterval = Duration(time.Second)
	}
	if ms.FailureTimeout == 0 {
		ms.FailureTimeout = Duration(6 * time.Second)
	}
	if ms.JoinGrace == 0 {
		ms.JoinGrace = Duration(3 * time.Second)
	}
	if ms.HandoffTimeout == 0 {
		ms.HandoffTimeout = Duration(15 * time.Second)
	}
	if ms.BatteryLowPercent == 0 {
		ms.BatteryLowPercent = 15
	}
	c.Pool.ApplyDefaults()
}

// ApplyDefaults fills unset pool values.
func (p *PoolConfig) ApplyDefaults() {
	s := &p.Storage
	if s.Type == "" {
		s.Type = "discard"
	}
	if s.Concurrency == 0 {
		s.Concurrency = 4
	}
	if s.MaxFileWait == 0 {
		s.MaxFileWait = Duration(5 * time.Minute)
	}
	if s.Timeout == 0 {
		s.Timeout = Duration(60 * time.Second)
	}
	if s.MaxBackoff == 0 {
		s.MaxBackoff = Duration(60 * time.Second)
	}
	if s.HTTP.Method == "" {
		s.HTTP.Method = "PUT"
	}
	if s.S3.Region == "" {
		s.S3.Region = "us-east-1"
	}
	for name, cam := range p.Cameras {
		if cam.URL == "" && len(cam.FFmpeg.Inputs) > 0 {
			in := cam.FFmpeg.Inputs[0]
			for _, i := range cam.FFmpeg.Inputs {
				if contains(i.Roles, "record") {
					in = i
					break
				}
			}
			cam.URL = in.Path
			if len(cam.FFmpeg.InputArgs) == 0 {
				cam.FFmpeg.InputArgs = in.InputArgs
			}
		}
		if cam.Segment.Duration == 0 {
			// The record presets use 10 second segments.
			cam.Segment.Duration = Duration(10 * time.Second)
		}
		if cam.Segment.MaxDuration == 0 {
			cam.Segment.MaxDuration = cam.Segment.Duration * 3
		}
		if cam.Buffer.HotWindow == 0 {
			cam.Buffer.HotWindow = Duration(30 * time.Second)
		} else if cam.Buffer.HotWindow < 0 {
			cam.Buffer.HotWindow = 0
		}
		if cam.RTSP.Transport == "" {
			cam.RTSP.Transport = "tcp"
		}
		if cam.Placement.Cost == 0 {
			cam.Placement.Cost = 1
		}
		if cam.Motion.On() {
			cam.Motion.ApplyDefaults()
		}
		cam.Detection.ApplyDefaults()
		p.Cameras[name] = cam
	}
}

var cameraName = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

// ValidCameraName reports whether name can be used for a camera.
func ValidCameraName(name string) bool { return cameraName.MatchString(name) }

// Validate checks the configuration.
func (c *Config) Validate() error {
	if err := c.Alerts.Validate(); err != nil {
		return err
	}
	var errs []error
	if !cameraName.MatchString(c.Node.ID) {
		errs = append(errs, fmt.Errorf("node.id %q may only use letters, digits, _ and -", c.Node.ID))
	}
	if !hwaccel.ValidMode(c.Node.GPU) {
		errs = append(errs, fmt.Errorf("node.gpu %q is not one of %s", c.Node.GPU, strings.Join(hwaccel.Modes, ", ")))
	}
	if c.Memory.Max != 0 && c.Memory.Max < c.Memory.Min {
		errs = append(errs, fmt.Errorf("memory.max (%s) is below memory.min (%s)", FormatBytes(int64(c.Memory.Max)), FormatBytes(int64(c.Memory.Min))))
	}
	if c.Memory.MaxPercent <= 0 || c.Memory.MaxPercent > 95 {
		errs = append(errs, errors.New("memory.max_percent must be in (0, 95]"))
	}
	if c.Mesh.Enabled {
		if len(c.Mesh.Secret) < 16 {
			errs = append(errs, errors.New("mesh.secret must be at least 16 characters when the mesh is enabled"))
		}
		if c.Mesh.FailureTimeout <= c.Mesh.HeartbeatInterval*2 {
			errs = append(errs, errors.New("mesh.failure_timeout must be more than twice mesh.heartbeat_interval"))
		}
	}
	if err := c.Pool.Validate(); err != nil {
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

// Validate checks the pool.
func (p *PoolConfig) Validate() error {
	var errs []error
	switch p.Storage.Type {
	case "s3":
		if p.Storage.S3.Bucket == "" {
			errs = append(errs, errors.New("pool.storage.s3.bucket is required"))
		}
	case "http":
		if !strings.Contains(p.Storage.HTTP.URL, "{key}") {
			errs = append(errs, errors.New("pool.storage.http.url must contain {key}"))
		}
	case "gdrive":
		errs = append(errs, p.Storage.GDrive.validate("gdrive", true))
	case "onedrive":
		errs = append(errs, p.Storage.OneDrive.validate("onedrive", false))
	case "dropbox":
		errs = append(errs, p.Storage.Dropbox.validate("dropbox", false))
	case "webdav":
		if !isHTTPURL(p.Storage.WebDAV.URL) {
			errs = append(errs, errors.New("pool.storage.webdav.url must be an http(s) URL"))
		}
	case "azure":
		if !isHTTPURL(p.Storage.Azure.ContainerURL) {
			errs = append(errs, errors.New("pool.storage.azure.container_url must be an http(s) URL"))
		}
	case "disk":
		if !filepath.IsAbs(p.Storage.Disk.Path) {
			errs = append(errs, errors.New("pool.storage.disk.path must be an absolute path"))
		}
	case "discard":
	default:
		errs = append(errs, fmt.Errorf("pool.storage.type %q is not one of s3, gdrive, onedrive, dropbox, webdav, azure, http, disk, discard", p.Storage.Type))
	}
	if err := ValidFiles(p.Storage.MinFileSize, p.Storage.MaxFileWait); err != nil {
		errs = append(errs, fmt.Errorf("pool.storage: %w", err))
	}
	if err := ValidUploadRate(p.Storage.MaxUploadRate); err != nil {
		errs = append(errs, fmt.Errorf("pool.storage: %w", err))
	}
	if r := p.Storage.Retention; r.Enabled && !p.Storage.CanManage() {
		errs = append(errs, fmt.Errorf("pool.storage.retention is not supported for %s", p.Storage.Type))
	} else if r.Days < 0 || r.QuietDays < 0 {
		errs = append(errs, errors.New("pool.storage.retention.days and quiet_days must not be negative"))
	}
	for name, cam := range p.Cameras {
		if cam.RetainDays < 0 {
			errs = append(errs, fmt.Errorf("camera %s: retain_days must not be negative", name))
		}
		if err := cam.Detection.validate(); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
		}
		if cam.Motion.On() {
			if err := cam.Motion.validate(); err != nil {
				errs = append(errs, fmt.Errorf("camera %s: %w", name, err))
			}
		}
		if !hwaccel.ValidMode(cam.GPU) {
			errs = append(errs, fmt.Errorf("camera %s: gpu %q is not one of %s", name, cam.GPU, strings.Join(hwaccel.Modes, ", ")))
		}
		if !cameraName.MatchString(name) {
			errs = append(errs, fmt.Errorf("camera name %q may only use letters, digits, _ and -", name))
		}
		if cam.URL == "" {
			errs = append(errs, fmt.Errorf("camera %s: url is required", name))
		}
		switch cam.Source {
		case "", "auto", "rtsp", "ffmpeg":
		default:
			errs = append(errs, fmt.Errorf("camera %s: source %q is not one of auto, rtsp, ffmpeg", name, cam.Source))
		}
		switch cam.RTSP.Transport {
		case "tcp", "udp", "auto":
		default:
			errs = append(errs, fmt.Errorf("camera %s: rtsp.transport %q is not one of tcp, udp, auto", name, cam.RTSP.Transport))
		}
		if cam.Segment.Duration < Duration(time.Second) {
			errs = append(errs, fmt.Errorf("camera %s: segment.duration must be at least 1s", name))
		}
		if cam.Segment.MaxDuration < cam.Segment.Duration {
			errs = append(errs, fmt.Errorf("camera %s: segment.max_duration must not be below segment.duration", name))
		}
		if cam.Placement.Cost < 0 {
			errs = append(errs, fmt.Errorf("camera %s: placement.cost must be positive", name))
		}
	}
	return errors.Join(errs...)
}

func (o OAuthDrive) validate(name string, needSecret bool) error {
	if o.ClientID == "" || o.RefreshToken == "" || (needSecret && o.ClientSecret == "") {
		want := "client_id and refresh_token"
		if needSecret {
			want = "client_id, client_secret and refresh_token"
		}
		return fmt.Errorf("pool.storage.%s needs %s", name, want)
	}
	return nil
}

func isHTTPURL(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

// CameraNames returns the enabled camera names, sorted.
func (p *PoolConfig) CameraNames() []string {
	names := make([]string, 0, len(p.Cameras))
	for n, c := range p.Cameras {
		if c.IsEnabled() {
			names = append(names, n)
		}
	}
	sort.Strings(names)
	return names
}

// Marshal renders the pool as YAML.
func (p *PoolConfig) Marshal() ([]byte, error) { return yaml.Marshal(p) }

// ExportYAML renders the whole configuration as YAML, then parses it again to
// be sure Aerie could read it back, so the UI never writes a file that would
// stop the node from starting. Device keys are held in the camera database,
// not in this struct, so an export never carries them. Camera URLs and storage
// credentials are part of the configuration and are written as they stand; the
// caller must keep the file private.
func (c *Config) ExportYAML() ([]byte, error) {
	b, err := yaml.Marshal(c)
	if err != nil {
		return nil, err
	}
	if _, err := Parse(b); err != nil {
		return nil, fmt.Errorf("the generated configuration did not parse: %w", err)
	}
	return b, nil
}

// Hash is a digest of the pool, used to break ties between two edits that
// carry the same version.
func (p *PoolConfig) Hash() string {
	if p.Blank() {
		return "" // loses every tie, see Newer
	}
	b, err := p.Marshal()
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:8])
}

// Blank is a pool nobody filled in: that of a new node, which gets the real one
// from the mesh. Emptying a pool on purpose raises its version, so it spreads.
func (p *PoolConfig) Blank() bool {
	return len(p.Cameras) == 0 && (p.Storage.Type == "" || p.Storage.Type == "discard")
}

// Newer reports whether pool (version, hash) a should replace b.
func Newer(aVersion int64, aHash string, bVersion int64, bHash string) bool {
	if aVersion != bVersion {
		return aVersion > bVersion
	}
	return aHash > bHash
}

func contains(l []string, s string) bool {
	for _, v := range l {
		if v == s {
			return true
		}
	}
	return false
}
