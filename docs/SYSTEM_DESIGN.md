# System design

Aerie is a cloud-first, self-hosted NVR made of three cooperating parts:

1. **Aerie UI** — a TypeScript / React 19 / Ant Design app in `web/`, served
   under `/aerie/` and embedded into the Go binary at build time.
2. **Node backend** — a single Go binary that reads cameras, keeps a RAM ring
   buffer, uploads to storage, serves the HTTP API and streams live/recorded
   video.
3. **Mesh** — a leaderless UDP mesh that shares cameras between nodes and
   moves them when a node joins, leaves, runs low on battery or loses its
   network.

Face detection, the face library, people tracking/counting (per camera and per
camera group) and camera groups run inside the node backend; see
[FACES.md](FACES.md).

```mermaid
flowchart LR
  subgraph Browser["Browser (Aerie UI at /aerie/)"]
    direction TB
    Shell["Shell: rail, header, theme menu, status bar"]
    Pages["Live · Events · Playback · Review · Detection · System · Mesh · Settings"]
    Shell --- Pages
  end

  subgraph Node["Aerie node (Go binary)"]
    direction TB
    API["HTTP API + embedded UI + auth"]
    NVR["NVR layer: recordings, VOD/HLS, events, settings"]
    Detect["Detection: motion → detector → tracker → events"]
    Core["Node core: reconcile, buffer, governor, uploader"]
    API --> NVR
    NVR --> Detect
    NVR --> Core
    Detect --> Core
  end

  Cameras["Cameras (RTSP / HTTP / ffmpeg)"]
  Storage["Storage (S3-compatible, Drive, WebDAV, Azure, disk, ...)"]
  Peers["Other mesh nodes (UDP 7946)"]

  Browser -- "HTTPS + WebSocket /live/mse, /ws, HLS /vod" --> API
  Core -- "RTSP / ffmpeg pipe" --> Cameras
  Core -- "HTTPS uploads" --> Storage
  Node <-- "signed heartbeats + gossip" --> Peers
```

Related documents: [ARCHITECTURE.md](ARCHITECTURE.md) (package-level data
path), [DETECTION.md](DETECTION.md) (detection and events),
[STORAGE.md](STORAGE.md) (storage backends), [UI.md](UI.md) (frontend pages
and routing), [FEATURES.md](FEATURES.md) (feature status) and
[INSTALLATION.md](../INSTALLATION.md) (build and deployment).

## Frontend design

```mermaid
flowchart TB
  subgraph UI["web/ — Vite + React 19 + TypeScript + Ant Design v6"]
    Entry["index.html + main.tsx<br/>pre-paint theme script"]
    Theme["theme.tsx<br/>light / dark / system, tokens"]
    Router["HashRouter<br/>App.tsx shell + routes"]
    Shell["Shell components<br/>rail/drawer nav, header, theme menu,<br/>sign-out, skip link, ErrorBoundary, NotFound,<br/>StatusBar (2 s overview poll)"]
    Pages["Pages<br/>Live · Events · Playback · Review · Detection ·<br/>System · Mesh · Settings"]
    Shared["Shared modules<br/>components/timeline (zoom, minimap, clock),<br/>hooks/usePolling, lib/* format & domain logic,<br/>api.ts (fetch + single-flight login redirect)"]
    Media["Media<br/>MSE live (/live/mse), MSE/HLS playback & event clips,<br/>StillPreview latest.jpg, fullscreen/PiP/zoom"]
    Entry --> Theme --> Router --> Shell
    Router --> Pages
    Pages --> Shared
    Pages --> Media
  end
  Pages -- "JSON /api/*, /api/aerie/*, /api/events*" --> API["Go API"]
  Media -- "WebSocket /live/mse/api/ws, /vod/*.m3u8, /ws" --> API
```

- **Build and delivery.** `npm run build` runs `tsc` and `vite build` with
  `base: "/aerie/"` into `web/dist`. `web/web.go` embeds that directory into
  the binary; the server mounts it at `/aerie/` with hashed assets immutable
  and `index.html` `no-store`. `web/dist` is generated and not committed.
- **Shell.** A fixed 52 px icon rail (drawer under 992 px), opaque 48 px
  header, internally scrolling content pane, and a fixed 32 px bottom status
  bar on every page. `HashRouter` keeps all routes under `/aerie/#/…`:
  `/` Live, `/events`, `/playback`, `/review`, `/detection`, `/system`,
  `/mesh`, `/settings` (with section redirects to Settings tabs).
- **State and data.** Pages own their view state in the URL hash query
  (camera/day/range/filter/event/view) so reload, sharing and Back/Forward
  restore the view. `hooks/usePolling.ts` polls with stale-response guarding,
  optional `serial` scheduling, `pauseWhenHidden` (default for repeated polls)
  and a `reloading` flag for buttons. Each page calls `api()`/`apiWithMeta()`
  from `src/api.ts`; 401s go through one `redirectToLogin()` preserving
  `?next=`.
- **Live and media.** Live uses `StillPreview` (`latest.jpg`) while idle or
  off-screen and opens a `ManagedMediaSource`/MSE WebSocket
  (`/live/mse/api/ws?src=<camera>`) only when live; HLS playback and event
  clips use `useHlsPlayer` (fragment-aware MSE with direct seek, native HLS
  only where MSE is absent). Video-only streams hide audio controls; context
  menu, stream stats, zoom/pan, PiP and fullscreen are client features.
- **Timeline.** `components/timeline/` is one shared seekable, zoomable,
  accessible timeline used by Events, Playback and Review: event spans coloured
  by label, motion bins, recording coverage, minimap, zoom levels, draggable
  handlebar, keyboard controls and timezone/12 h `timeConfig` labels.
- **Settings, Detection and Faces.** Settings has Aerie tabs (Cameras, Storage,
  Memory, Features), client UI preferences (localStorage), and read-only or
  capability-gated views for the remaining configuration sections. The
  Detection page owns the master detection switch, sensitivity thresholds
  (motion threshold, motion contour area, minimum detection box share and
  area, with presets, plus a people counting & faces subgroup: minimum face
  size, person match threshold and count window), per-type switches (`motion`
  plus `/api/labels`), stage switches (motion/tracking/events), per-camera
  switches, the "Count people" toggle with a 5 s visible-only
  `/api/aerie/people` poll and per-camera/per-group live counts, and camera
  groups; it saves through `PUT /api/aerie/settings/extras` with
  `people`/`groups` and the face sensitivity fields. The Faces page
  (`/faces`, `?person=<id>` or `/faces/<id>`) reads the Go face library
  (`/api/aerie/faces`, `/api/aerie/faces/{id}`), supports enroll with a photo
  (FileReader data URL), rename and delete, and shows a selected person's live
  camera tiles (`MsePlayer`, with thumbnail fallback) above recordings newest
  first with clip modal/VOD-to-MP4 fallback, download, snapshot, Playback and
  Events links. Events adds an optional Face filter that sends
  `face=<person_id>` to `/api/events`.
- **Theming.** `theme.tsx` resolves `aerie-ui-theme` then a stored JSON
  theme value, follows `prefers-color-scheme` in `system` mode, sets
  `data-theme`/`color-scheme` before paint, and overrides Ant Design tokens so
  text, placeholders, tags, status bar values and filled controls meet WCAG
  AA in light and dark. Slate surfaces with teal accents (`#14b8a6`
  decorative, `#0f766e`/`#115e59` for filled controls).
- **Accessibility/responsive.** Landmarks, skip link, `aria-current`,
  focus-visible rings, reduced-motion support, keyboard operable timeline and
  controls, 390 px phone layouts, 768 px tablet and 1024 px desktop captures.

## Backend design

```mermaid
flowchart TB
  subgraph API["internal/api"]
    Mux["HTTP mux / auth middleware"]
    Routes["REST + WebSocket + media handlers<br/>/api/*, /api/aerie/*, /api/events*,<br/>/live/mse/api/ws, /vod, /ws, /aerie/"]
    Mux --> Routes
  end

  subgraph NodeCore["internal/node"]
    Reconcile["reconcile: assignment → camera runners<br/>make-before-break handoff"]
    Runner["camera runners: native RTSP or ffmpeg"]
    Buffer["RAM rings + memory governor<br/>(internal/buffer, internal/memory)"]
    Uploader["priority uploader with retry/backoff<br/>(internal/upload)"]
    Reconcile --> Runner --> Buffer --> Uploader
  end

  subgraph Detection["Detection pipeline"]
    Motion["motion analysis<br/>(ffmpeg frames, internal/motion)"]
    Detector["detector: motion boxes / model<br/>(internal/detect)"]
    Tracker["tracker (internal/track)"]
    Events["event store: metadata, JPEG snapshot/thumbnail,<br/>clip range, retention limits (internal/event)"]
    Motion --> Detector --> Tracker --> Events
  end

  subgraph NVRPkg["internal/nvr + internal/api/nvr*.go"]
    Conf["NVR config + camera pool view"]
    Live["live: MSE websocket, MPEG-TS, latest.jpg (internal/live)"]
    VOD["VOD/HLS playlists + clip muxing (internal/archive)"]
    Settings["settings/retention/discovery APIs"]
  end

  Routes --> NodeCore
  Routes --> NVRPkg
  Routes --> Events
  Runner --> Motion
  Events --> Routes
  Uploader --> Sinks["Storage sinks (internal/upload)<br/>S3, Drive, OneDrive, Dropbox, WebDAV, Azure, HTTP, disk, discard"]
  NodeCore <--> Mesh["internal/mesh + internal/placement<br/>(UDP heartbeats, gossip, placement)"]
```

- **Entry points.** `cmd/aerie` parses flags/config, starts the node and the
  HTTP server. `cmd/aerie-devlab` starts a synthetic RTSP server, generates
  test cameras and an in-memory S3 for local development.
- **Config.** `internal/config` loads YAML from a file, stdin, URL or
  `AERIE_CONFIG`, expands `{AERIE_*}` environment references, validates and
  hashes the pool. `internal/nvr` reads the optional NVR configuration
  (`nvr.config`) and exposes normalized cameras, labels, zones and settings. UI mutations saved through `node.settings_file` override the
  configuration and are re-applied on start.
- **Ingest and buffer.** Camera runners read RTSP natively or via ffmpeg,
  hand MPEG-TS bytes to `internal/tsseg`, which cuts self-contained segments
  on keyframes (PAT/PMT at the head). `internal/buffer` keeps segments in RAM
  with per-camera `hot_window`, `max_pending` and priority. The governor in
  `internal/memory` computes the budget from `/proc/meminfo` or cgroup limits
  and evicts uploaded/retained video first, then pending video lowest
  priority/oldest first.
- **Uploads and storage.** `internal/upload` writes objects to the configured
  backend with retry/backoff; uploaded video stays in RAM until its hot window
  ends. `internal/archive` and the VOD/retention layers index segments for
  playback, snapshots, event clips and retention enforcement (age, total
  size, free space, quiet days).
- **Live and playback.** `internal/live` serves latest stills, MPEG-TS and the
  MSE WebSocket; the browser receives fragmented MP4 and feeds a
  `SourceBuffer`. Playback and event clips use HLS VOD playlists
  (`/vod/{camera}/start/{from}/end/{to}/index.m3u8`) backed by the archive,
  with MP4 fallbacks. `events.go` exposes event lists, summaries, snapshots,
  thumbnails, clips, deletion and the `/ws` websocket topic.
- **Auth and security headers.** When `api.token` is set, `/api/*` requires a
  bearer token or a signed session cookie; `POST /api/login` issues the
  cookie, `GET /api/logout` clears it, `/login` serves the sign-in page
  (embedded fallback or a `login.html` from `nvr.ui_dir`). Static UI
  responses set cache and frame policy (`no-store` index, immutable hashed
  assets, `X-Frame-Options: SAMEORIGIN`).
- **Settings and Detection APIs.** `GET/PUT /api/aerie/settings/extras`
  carries `{enabled, motion, detection, events, types, cameras, sensitivity}`:
  - `enabled` — master detection switch; when off, motion analysis, tracking
    and event creation stop, recordings/uploads continue.
  - `motion` — run ffmpeg motion analysis per camera.
  - `detection` — run the detector/tracker (follow what moves).
  - `events` — keep tracked objects as events.
  - `types` — per-label switches (built-in `motion` plus labels from
    `/api/labels`); explicit `false` drops that label before tracking.
  - `cameras` — per-camera detection switches; explicit `false` skips motion
    analysis and detection for that camera.
  - `sensitivity` — optional `{motion_threshold, motion_contour_area,
    detection_min_share, detection_min_area}`. Zero or missing values keep
    the defaults (30, 10, 0.001, camera `detection.min_area`). The motion
    threshold/contour area override the camera motion config in the detector
    (`SetExtras` validates ranges, returns 400 on invalid values and restarts
    cameras when they change); `detection_min_share` is the smallest motion
    box share kept as a detection and `detection_min_area` overrides the
    detector minimum area without restarting cameras.
  Changes are persisted, and master/motion/camera changes restart cameras so
  the ffmpeg analysis pipeline is created or torn down consistently.

## Detection pipeline

```mermaid
sequenceDiagram
  participant Cam as Camera runner
  participant Mot as Motion analyzer
  participant Det as Detector + tracker
  participant Ev as Event store
  participant UI as Aerie UI

  Cam->>Mot: analysed frames (ffmpeg, configurable fps)
  Mot->>Mot: motion boxes (threshold, masks, region)
  Mot->>Det: motion boxes when master, motion,<br/>stage, camera and type switches allow
  Det->>Det: detector (motion boxes or model) → NMS →<br/>type filter → tracker (Kalman, stationary)
  Det->>Ev: start / update / end tracks
  Ev->>Ev: snapshot + thumbnail JPEG, clip range,<br/>score, zones, limits (keep, retain)
  Ev-->>UI: REST /api/events*, WS /ws events topic
  UI->>Det: GET/PUT /api/aerie/settings/extras
```

Details and API routes are in [DETECTION.md](DETECTION.md). Without a
configured object model, motion boxes themselves are the detections,
labelled `motion`; object label switches apply when a model produces those
labels. Events live in memory (bounded by `keep`/`retain` and the 24 h
window) with snapshots/thumbnails/clips from recordings.

## Mesh design

```mermaid
sequenceDiagram
  participant A as Node A
  participant B as Node B
  participant C as Node C

  loop every heartbeat_interval (1 s)
    A->>B: signed heartbeat (UDP multicast + peers + gossip)
    A->>C: signed heartbeat
    B-->>A: heartbeat: cameras, active list, load, pool version/hash
  end
  Note over A,C: HMAC-SHA256 auth, sequence watermark, ±60 s window
  Note over A,B,C: same member list + same camera pool →<br/>identical weighted rendezvous placement
  A->>B: new owner starts camera immediately (make-before-break)
  B-->>A: heartbeat lists camera active
  A->>A: stop old runner after handoff_timeout at latest
  A->>C: GET /mesh/pool when peer has newer pool (version, hash)
```

- **Transport.** One UDP socket (default `:7946`): multicast group
  `239.255.77.77:7946` (TTL 1) on multicast-capable interfaces, plus static
  `mesh.peers` and addresses learned by gossip. `multicast: "off"` restricts
  to unicast peers.
- **Authentication.** Heartbeats are signed with
  `HMAC-SHA256(key = HMAC(secret, "aerie mesh auth v1"))`. Replays are
  rejected by a per-node `(incarnation, sequence)` watermark kept for 10
  minutes plus a ±60 s timestamp window; clocks must agree within 60 s.
- **Membership and failure.** A node silent for `failure_timeout` is dead; a
  newly seen node is eligible for cameras after `join_grace`. Low-battery
  phones shed cameras (make-before-break) without leaving the mesh.
- **Placement.** `internal/placement` is a pure weighted rendezvous hash with
  bounded load (`1.25 ×` fair share), heaviest cameras first, after
  eligibility filters (labels, ffmpeg availability, `max_cameras`,
  draining nodes). Weight comes from node config or the memory budget
  (powers of two, capped), so small memory changes do not flap cameras.
- **Handoff.** The new owner starts recording immediately; the old owner
  stops once the new owner reports the camera active, or after
  `handoff_timeout`. A dead owner has nothing to stop.
- **Pool sync.** Heartbeats carry `(pool version, pool hash)`. A node seeing
  a newer pool fetches `GET /mesh/pool` from that peer, decrypts with
  `AES-256-GCM(key = HMAC(secret, "aerie mesh pool v1"))`, validates and
  applies it. The pool is never persisted; every node rebuilds it from
  peers/config on start.
- **UI.** The Mesh page polls `/api/aerie/overview` every 2 s (serial, paused
  when hidden) and renders summary tiles, a wire map, node cards with
  resource sparklines, links/cameras/queues/uploads tables; the status bar
  also reads the same overview every 2 s.

## Request and data flows

```mermaid
flowchart LR
  subgraph Live["Live view"]
    L1["Live page"] -- "GET /api/cameras, /api/aerie/overview" --> API
    L1 -- "WebSocket /live/mse/api/ws?src=cam" --> MSE["internal/live MSE"]
    MSE -- "fMP4 fragments" --> L1
    L1 -- "latest.jpg while idle" --> Still["GET /api/cameras/{name}/latest.jpg"]
  end

  subgraph Playback["Playback / Review / Events clips"]
    P1["Playback page"] -- "recordings, summary, events" --> API
    P1 -- "GET /vod/{cam}/start/{from}/end/{to}/index.m3u8" --> VOD["internal/archive VOD"]
    P1 -- "fallback /api/{cam}/start/{from}/end/{to}/clip.mp4" --> Clip["clip muxer"]
  end

  subgraph DetectionPage["Detection page"]
    D1["Detection page"] -- "GET /api/aerie/settings" --> API
    D1 -- "GET /api/labels, /api/events*, /api/events/summary" --> API
    D1 -- "PUT /api/aerie/settings/extras" --> API
  end
```

- **Recording:** camera → source → segmenter → RAM ring → uploader →
  storage; ring retention and governor bound memory.
- **Live:** browser opens the MSE socket only while live and visible;
  idle/off-screen tiles use cache-busted stills; expanded modal pauses when
  the tab is hidden.
- **Playback/Review/Events:** shared timeline driven by recordings, motion
  bins and event spans; the URL hash query holds camera/day/range/filter;
  VOD playlists are seek-aware (load only nearby fragments).
- **Detection:** master/type/camera/sensitivity settings saved in node
  settings; events surfaced through REST/WS; per-type switches filter
  detections before tracking and sensitivity thresholds filter motion boxes
  before and inside detection.
- **Mesh:** placement reconciles continuously; changes hand off
  make-before-break; the pool syncs with encryption.

## Persistence and deployment

- **Configuration:** YAML file/stdin/URL/env; secrets resolved from
  environment variables; `node.settings_file` stores UI overrides; browser UI
  preferences use `localStorage` (`aerie-ui-theme`, `autoLiveView`,
  `alertVideos`, `playbackRate`, `weekStartsOn`, `aerie-playback-rate`,
  `aerie-playback-muted`, `aerie-live-auto`, view/layout preferences).
- **Memory-only by default:** no recording directory/database/cache unless
  `node.settings_file`, `node.disks` or disk storage is configured. Logs go to
  stderr; container root filesystem can be read-only.
- **Deployment topology:** one binary/container per node, host networking for
  mesh multicast, `5080/tcp` for UI/API, `7946/udp` for mesh. A single node
  without mesh is the common homeserver/LAN deployment; more nodes (including
  Android phones) join with the same secret and pool. Cloud storage keeps the
  archive when a node's RAM is lost.
- **Build pipeline:** Node stage builds the UI (`npm ci`, `npm run build`),
  Go stage embeds `web/dist` and compiles a static binary, runtime image adds
  ffmpeg/ca-certificates/tzdata and runs as UID 65534. See
  [INSTALLATION.md](../INSTALLATION.md) for source, Docker and homeserver
  recipes.

## Failure model

| Event | Effect |
|---|---|
| camera drops | runner reconnects with backoff (1 s → 30 s); partial segment is closed and uploaded |
| camera stalls (no bytes for 20 s) | source restarted |
| cloud unreachable | segments stay in RAM and retry with backoff; governor drops low-priority video first |
| node killed | cameras move after `failure_timeout`; RAM-only video not uploaded is lost |
| node stopped (SIGTERM) | cameras stop, buffer uploads within `node.shutdown_timeout`, peers take over |
| node joins | takes its fair share; old owners hand off make-before-break |
| network partition | each side records reachable cameras; duplicates possible, gaps not, if a side can reach the camera |
