# Aerie - cloud-first, self-hosted NVR

<img src="web/logo.svg" alt="Aerie" width="110">

Aerie is a **cloud-first, self-hosted network video recorder (NVR)**. It
records network cameras **into memory** and uploads them straight to **cloud
or network storage**. Unless you choose a local disk as the storage, it keeps
nothing on the device: no recording directory, no database, no cache, no temp
files. Phones, Raspberry Pis and servers on the same network form a
**leaderless mesh**: they share the camera pool between them and pick up a
device's cameras when that device dies.

Aerie also detects and tracks people: a pure-Go face pipeline builds a **face
library** of known and unknown people, **people counting** works per camera
and per **camera group** (off by default), and tracked motion becomes events
with snapshots and clips. Live view, events, playback, review, detection
controls and mesh management all live in one mobile-ready web UI, with an
Android app alongside.

```text
┌───────────────────────────── Aerie UI  (/aerie/) ─────────────────────────────┐
│  Live · Events · Playback · Review · Detection · Faces · System · Mesh · Settings│
│  fixed rail · header · bottom status bar · light / dark / system · phone ready │
└──────────────────────────────────────┬────────────────────────────────────────┘
                                       │ HTTP + WebSocket (/api, /live/mse, /vod, /ws)
┌──────────────────────────────────────▼────────────────────────────────────────┐
│ node (phone, Pi, server)                                                       │
│  camera pool ─► source ─► TS segmenter ─► RAM ring ─► uploader ────────────────┼──► S3 / R2 / B2 /
│  detection: motion ─► detector ─► tracker ─► events     (memory governor)     │    Drive / WebDAV /
│  embedded UI + API: live MSE, playback VOD, events, settings, discovery, mesh  │    Azure / disk
└──────────────────────────────────────▲────────────────────────────────────────┘
                                       │ signed UDP heartbeats (multicast + gossip)
                                       ▼
                     other nodes + Android phones: same deterministic placement,
                     no leader; cameras move on failure or join
```

New here? [INSTALLATION.md](INSTALLATION.md) covers building from source,
Docker, a homeserver deployment, upgrading and troubleshooting. The full
architecture is in [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md).

## What it does

- **Cloud-first storage.** Recording uploads directly to S3 (AWS, R2, B2,
  MinIO, GCS), Google Drive, OneDrive, Dropbox, WebDAV, Azure Blob, HTTP or a
  local disk; playback and retention work from S3, Google Drive and local
  disk. The local disk is only the storage type you opt into; everything else
  goes from camera socket to RAM to the cloud.
- **Face detection, face library and people counting.** Event pictures are
  scanned with a pure-Go face pipeline; detected faces are embedded, clustered
  into known and unknown people, linked to events, and listed and managed
  through the face library API. The people counter reports who is currently
  seen per camera and per camera group (off by default; observations are still
  recorded). See [docs/FACES.md](docs/FACES.md).
- **Camera groups.** Group cameras by location (for example `outside: [yard,
  door]`) to get combined people counts and one-click camera-group filters in
  Events and Review.
- **Finds more cameras.** With `discovery.auto` (or Settings > Cameras),
  devices on the cameras' subnet that use the same RTSP software, port and
  path, and send H.264 or H.265, are added and recorded with the same
  settings. A password is only sent to such a device, and never in clear text.
  Removed cameras stay removed. A camera that streams at an address of its
  own is asked for it over ONVIF when `discovery.onvif` has a `username` and
  `password` (use `{AERIE_ONVIF_PASSWORD}` to keep it out of the file).
- **Remembers its cameras.** With `node.settings_file` set, cameras are kept in
  `aerie.db` (SQLite) beside it, each marked as declared in `yaml`,
  `discovered` or `manual`. The configuration file is imported on every start:
  an edited entry wins, one removed from the file goes, and everything else
  keeps what changed since. Cameras can also be added by hand in Settings.
- **Sound and movement.** Listen to cameras, raise events on loud sounds and
  pan or tilt them: see [docs/AUDIO_AND_MOVEMENT.md](docs/AUDIO_AND_MOVEMENT.md).
- **Workflows.** Speak, move a camera or call a webhook when something is
  seen: see [docs/WORKFLOWS.md](docs/WORKFLOWS.md).
- **Real objects.** With the [object detector](docs/DETECTION.md#object-detector),
  events are people, bicycles, cars, motorcycles, dogs and cats, not bare motion.
- **No local storage needed.** Unless the storage is set to `disk`, video goes from a camera socket (or an ffmpeg pipe)
  into RAM and from RAM to the cloud. Configuration can come from stdin, an
  HTTP(S) URL, an environment variable or a read-only mount. Logs go to
  stderr. Traced with `strace` while recording through both the native RTSP
  reader and ffmpeg: Aerie and its ffmpeg child issued no file write,
  create, rename or delete. They only read `/proc`, cgroup limits and shared
  libraries.
- **Memory that adapts.** A governor sets the buffer budget to a share of
  what the system (or the container's cgroup) has free, between a
  **minimum you set** and an optional maximum, and recomputes it every few
  seconds. When memory runs short, Aerie evicts in this order: uploaded
  video kept for live view (the "hot window") goes first, then unuploaded
  video, lowest priority camera and oldest segment first. The Go GC is told
  the budget too (`GOMEMLIMIT`).
- **Configurable per camera.** You choose how long recent video stays in RAM
  after upload, how much unuploaded video a camera may hold while the cloud
  is down, its eviction and upload priority, whether it uploads at all
  (memory-only cameras for live view), its segment length and its audio.
- **Self-contained segments.** The stream is cut into MPEG-TS segments that
  start with PAT/PMT and a keyframe, so each object in the bucket plays on
  its own. The tests decode every segment with ffprobe for H.264 and H.265.
- **Decentralized mesh.** Nodes discover each other by UDP multicast. Where
  multicast is blocked, they use static peers plus gossip. Heartbeats are
  HMAC-signed with a shared secret and protected against replay. Each node
  computes the same camera placement from the same member list (weighted
  rendezvous hashing with bounded load), so there is no leader or server
  and no election.
- **Failover and rebalancing.** When a node goes silent, its cameras move to
  the survivors within about `failure_timeout`. When a node joins, it takes
  its fair share **make-before-break**: the old owner keeps recording until
  the new one reports the camera live. Phones on low battery hand off
  their cameras. Nodes with more memory get more cameras, and cameras can be
  pinned to nodes by label or need ffmpeg.
- **One pool, edited anywhere.** The camera pool and storage settings are
  shared over the mesh, encrypted with AES-GCM under the mesh secret.
  `PUT /api/pool` on any node, or `Mobile.updatePool()` on a phone, spreads
  to every node. The pool is never persisted.
- **Android.** The `mobile` package binds with gomobile. The `android/`
  directory has a foreground-service app that holds the multicast, Wi-Fi
  and wake locks and reports the battery. The native RTSP reader means
  phones need no ffmpeg.

## Email alerts

Aerie can email an administrator through any SMTP server when uploads have
failed for 5 minutes (with a daily reminder), when video had to be dropped
before it was uploaded, and when uploads work again. Set it in **Settings >
Storage > Email alerts**, or under `alerts` in the configuration file (see
[config/config.example.yml](config/config.example.yml)). Each node of a mesh
sends its own.

## Quick start (no cameras or cloud account needed)

```bash
make build
```

```bash
./bin/aerie-devlab        # synthetic RTSP cameras + in-memory S3; prints a pool
```

In another terminal, put the printed `pool:` into a config and run:

```bash
AERIE_CONFIG="$(cat my-config.yml)" ./bin/aerie
```

Open <http://localhost:5080/aerie/> for the Aerie UI (Live, Events,
Playback, Review, Detection, System, Mesh, Settings).

```bash
curl -s localhost:5080/api/stats | jq .memory
```

```bash
ffplay http://localhost:5080/api/cameras/cam0/live.ts
```

For a real deployment, start from [config/config.example.yml](config/config.example.yml)
and follow [INSTALLATION.md](INSTALLATION.md).

## Configuration in brief

```yaml
node:   { id: garage-pi, labels: [lan-a] }
memory: { min: 256MiB, max: 2GiB, max_percent: 50, reserve: 256MiB }
mesh:   { enabled: true, secret: "{AERIE_MESH_SECRET}" }
api:    { listen: ":5080", token: "{AERIE_API_TOKEN}" }
pool:
  version: 1
  storage: { type: s3, s3: { endpoint: https://…, bucket: cams, access_key: …, secret_key: … } }
  cameras:
    front_door:
      url: rtsp://user:{AERIE_CAM_PW}@192.168.1.20/stream1
      buffer: { hot_window: 60s, max_pending: 256MiB, priority: 10 }
```

Budget: `clamp((available + buffered − reserve) × max_percent%, min, max)`.

Objects land at
`<prefix>/<camera>/YYYY/MM/DD/HH/<UTC start>_<node>_<seq>.ts`, with the
camera, node, start, end and keyframe flag as object metadata.

## Interface

Aerie's UI is a TypeScript app (Vite, React 19, Ant Design) in [`web/`](web/),
served at `/aerie/` and embedded into the Go binary. `make web` builds it into
`web/dist` (generated output, not committed). It has eight screens with
deep-linkable URLs, a shared seekable timeline, light/dark/system themes,
phone layouts and a fixed bottom status bar on every page.

| Screen | Route | What it does |
|---|---|---|
| **Live** | `/` | Camera wall with search and filters, still previews while idle, MSE live streams, deep-linkable expanded view, context menu, stream stats, snapshot, zoom/pan, PiP and fullscreen |
| **Events** | `/events` | Server-paged event browser with filters, sorts, table/grid/summary views, seekable event clips, live updates and detail drawer |
| **Playback** | `/playback` | Day recordings with shared timeline, hour strip, seek-aware HLS/MSE player, keyboard shortcuts, fullscreen, clip download |
| **Review** | `/review` | Rolling last 24 h or chosen day, motion/event timeline, Motion mode, multi-select, detail drawer with clip/download links |
| **Detection** | `/detection` | Detection control center: master switch, per-type and per-camera switches, pipeline stages, live activity tiles and recent detections |
| **Faces** | `/faces` | Go face library (known and unknown people, photo enrollment, rename/delete) and face search: live camera streams of the person on top, then chronologically sorted recordings with clip playback/download and Playback/Events links |
| **System** | `/system` | Node health, memory/upload/archive/buffer cards, sparklines, cameras, mesh summary, storage, logs |
| **Mesh** | `/mesh` | Mesh summary, wire map, node cards with charts, links, cameras, queues and uploads |
| **Settings** | `/settings` | Cameras and discovery, storage, memory, features summary, UI preferences and read-only configuration views |

<table>
  <tr>
    <td><img src="docs/screenshots/live-light.png" alt="Live screen"></td>
    <td><img src="docs/screenshots/events-list.png" alt="Events screen"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/playback-playing.png" alt="Playback screen"></td>
    <td><img src="docs/screenshots/review-day.png" alt="Review screen"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/detection-overview.png" alt="Detection screen"></td>
    <td><img src="docs/screenshots/system-overview.png" alt="System screen"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/faces-library.png" alt="Faces screen"></td>
    <td><img src="docs/screenshots/faces-search-live-recordings.png" alt="Face search with live streams and recordings"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/mesh-overview.png" alt="Mesh screen"></td>
    <td><img src="docs/screenshots/settings-storage.png" alt="Settings screen"></td>
  </tr>
</table>

Shell, theming and mobile: [light](docs/screenshots/shell-light-1440.png)
· [dark](docs/screenshots/shell-dark-1440.png)
· [phone](docs/screenshots/live-mobile.png).
See [docs/UI.md](docs/UI.md) for routing, shell, theming, settings coverage and
every screenshot, and [docs/FEATURES.md](docs/FEATURES.md) for feature status and
known limits.

## System design

```mermaid
flowchart LR
  subgraph UI["Aerie UI (/aerie/)"]
    Shell["Shell: rail, header, status bar, theme"]
    Pages["Live · Events · Playback · Review ·<br/>Detection · System · Mesh · Settings"]
    Timeline["Shared timeline + media players<br/>(MSE live, HLS VOD, stills)"]
    Shell --> Pages --> Timeline
  end

  subgraph Node["Aerie node (Go binary)"]
    API["HTTP API + auth + embedded UI"]
    NVR["NVR layer<br/>recordings, VOD, events, settings, discovery"]
    Detect["Detection<br/>motion → detector → tracker → events"]
    Core["Node core<br/>reconcile · camera runners · RAM rings ·<br/>memory governor · priority uploader"]
    API --> NVR --> Detect --> Core
    NVR --> Core
  end

  Cameras["Cameras<br/>RTSP / HTTP / ffmpeg"]
  Storage["Storage<br/>S3 / Drive / WebDAV / Azure / disk"]
  Peers["Other nodes + Android phones<br/>UDP 7946 mesh"]

  UI -- "JSON API + WebSocket /live/mse + HLS /vod" --> Node
  Core -- "RTSP / ffmpeg pipe" --> Cameras
  Core -- "HTTPS uploads" --> Storage
  Node <-- "signed heartbeats + gossip" --> Peers
```

- **Frontend.** React 19 + TypeScript + Ant Design v6, Vite build embedded in
  the binary, `HashRouter` routes under `/aerie/`. Pages keep view state in the
  URL hash query; a shared `usePolling` hook handles serial/visibility-aware
  polling; one shared seekable timeline powers Events, Playback and Review;
  one `api()` layer handles errors and single-flight login redirects; a theme
  provider applies slate/teal tokens and WCAG AA contrast in light and dark.
- **Backend.** A single Go binary (`cmd/aerie`) with `internal/node`
  orchestrating camera runners, TS segmenter, RAM rings, memory governor and
  storage uploader; `internal/api` exposes REST, WebSockets, live MSE, HLS
  VOD, events, settings and the embedded UI; `internal/nvr` reads the optional
  NVR config (`nvr.config`); `internal/detect`, `motion`, `track` and `event`
  form the detection pipeline, with `internal/faces` for face detection, the
  face library and people observations. See
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
  [docs/DETECTION.md](docs/DETECTION.md).
- **Mesh.** Leaderless UDP mesh (`internal/mesh`): HMAC-SHA256 signed
  heartbeats over multicast plus static peers and gossip, replay protection,
  failure/join timing, deterministic weighted rendezvous placement with
  bounded load (`internal/placement`), make-before-break handoff, and
  AES-256-GCM encrypted pool sync over `GET /mesh/pool`. No leader or
  election; Android phones can join with the same secret.
- **Storage and retention.** Segments are cut on keyframes, held in RAM per
  camera hot window/pending limit, uploaded by priority with retry/backoff,
  and moved to the configured backend; retention can delete by age, total
  size, free space and quiet days. `internal/live` serves live MSE/stills and
  `internal/archive` serves VOD playback and clips.
- **Detection and settings.** Detection has a master switch, per-type switches
  (`motion` + model labels), stage switches (motion analysis, tracking,
  events), per-camera switches, camera groups and the people counter,
  persisted through
  `GET/PUT /api/aerie/settings/extras` and shown on the Detection page; see
  [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) for sequence diagrams,
  failure model and deployment topology.

## Optional NVR config and static UI

Aerie can read an optional NVR configuration (`nvr.config`) for cameras,
zones, labels and model defaults. When `nvr.ui_dir` is set, that static
directory is served at `/`; Aerie's own UI is always at `/aerie/`.
`/aerie/settings` and `/aerie/mesh` redirect to those pages of the app.
[docs/FEATURES.md](docs/FEATURES.md) lists the feature status and known limits.

## Documentation

| Document | Contents |
|---|---|
| [INSTALLATION.md](INSTALLATION.md) | build from source, Docker, homeserver deployment, upgrading, tests, troubleshooting |
| [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) | frontend/backend architecture, detection pipeline, mesh, request flows, persistence and failure model |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Go packages, data path, memory governor, mesh details |
| [docs/DETECTION.md](docs/DETECTION.md) | motion, detector, tracker, events and detection API/settings |
| [docs/STORAGE.md](docs/STORAGE.md) | storage backends and retention |
| [docs/UI.md](docs/UI.md) | screens, shell, routing, theming, settings and screenshots |
| [docs/FEATURES.md](docs/FEATURES.md) | feature status and known limits |

## API

| Endpoint | |
|---|---|
| `GET /api/health` | liveness (no token) |
| `GET /api/aerie/stats` | memory, buffer, uploads, mesh members, per camera state |
| `GET /api/cameras/{name}/latest.jpg` | recent still (needs ffmpeg) |
| `GET /api/cameras/{name}/live.ts` | live MPEG-TS from the newest keyframe in RAM |
| `GET /api/cameras/{name}/segments[/{seq}]` | segments in RAM, and their bytes |
| `GET` / `PUT /api/pool` | pool with secrets masked / replace the pool (needs `api.token`) |
| `GET /metrics` | Prometheus metrics |
| `GET /mesh/pool` | pool encrypted for mesh peers |

With `api.token` set, every endpoint except `/api/health` needs
`Authorization: Bearer <token>` (or `?token=` for players).

## Storage backends

`pool.storage.type` is one of `s3` (AWS, R2, B2, MinIO, GCS), `gdrive`,
`onedrive`, `dropbox`, `webdav` (Nextcloud, ownCloud, NAS), `azure`, `http` or
`discard`. See [docs/STORAGE.md](docs/STORAGE.md) for each one's settings.

## Android

```bash
make android-aar   # gomobile bind → android/app/libs/aerie.aar (needs SDK + NDK)
```

Then open `android/` in Android Studio. The app needs only the node part
of the config: the mesh secret, plus a memory floor if you want one. It gets
the camera pool from any node already in the mesh. For Termux or
`adb shell`, `make android` builds a static CLI.

The app's screen shows the device's traffic per second, its video memory, and a
moving wire map of the mesh with latency and hops. It needs Android 5.0 or
later. It asks to be excused from battery optimisation, points to the maker's
background settings, and starts again after a reboot if it was running. A phone
has no ffmpeg, so it detects no motion and takes cameras that want it only when
no other node can.

The app joins the mesh by itself once it has the mesh secret, and keeps the
mesh's cameras and storage login on the phone, encrypted with that secret, so
it can carry on when every other node is gone. Lose the phone and the storage
login should be revoked. Cameras are searched for on whatever networks the
phone is on, including its hotspot. On mobile data this uploads everything the
cameras record.

## Testing

```bash
make test
```

Besides unit tests (buffer eviction order, governor formula, segmenter
against real H.264/H.265, placement balance, failover churn, mesh auth,
replay protection and gossip, uploader retries), two end-to-end tests run
whole nodes against an in-process RTSP server, ffmpeg test cameras and an
in-memory S3:

- **failover**: 3 nodes, 4 cameras. Only one node starts with the pool and
  the others receive it over the mesh. The busiest node is killed, and the
  survivors take over in about 2s and keep uploading.
- **join**: 6 cameras on 2 nodes. A third node joins and the cameras
  rebalance to 2/2/2. Nothing moves between the old nodes, and every camera
  stays recorded throughout the handoff.

## Limits, stated plainly

- **Video in a dead node's RAM is lost.** That is the cost of no local
  storage. The window is roughly one segment plus upload time. Shorten it
  with smaller `segment.duration`. While the cloud is unreachable, the
  window grows to whatever is pending. The governor keeps that bounded and
  drops the lowest-priority, oldest video first.
- During a gap of up to `failure_timeout` + reconnect time after a node
  dies, its cameras are not recorded. During make-before-break handoffs,
  two nodes briefly upload the same camera, under different object keys.
- Mesh members' clocks must agree within 60s (heartbeats outside that are
  rejected as possible replays).
- Object detection models, MQTT, web push and some integrations are not
  implemented yet; see [docs/FEATURES.md](docs/FEATURES.md) for the feature
  status and known limits.
- The Android app scaffold and the Docker image have not been built in
  this repository's CI yet. The Go code cross-compiles for `android/arm64`.
