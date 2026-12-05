# Feature status

Aerie is a cloud-first, self-hosted NVR written in Go, with
recordings held in memory and stored in the cloud.
The API has 108 routes.
It is implemented entirely in Go.

Anything not implemented answers `501`, or an empty list where the truthful answer
is "none". Switches that are not implemented show as off.

| Area | State |
|---|---|
| `config.yml` parsing, defaults, camera inheritance | implemented; validated against the golden fixture in `internal/nvr/testdata` |
| Config validation, saving from the UI | not started |
| Web UI | Aerie's own React + Ant Design UI at `/aerie/` with eight screens (Live, Events, Playback, Review, Detection, System, Mesh, Settings), a fixed 52px rail (drawer under 992px), opaque header, theme menu (Light/Dark/System with pre-paint anti-FOUC and JSON theme interop), sign-out control, styled 404/ErrorBoundary and a fixed 32px bottom status bar. The static UI still runs unmodified from `nvr.ui_dir` at `/`. Palette is the approved new-UI slate + teal, an accepted divergence from the blue (`#4d6ef5`/`#257de0`): filled controls use the contrast-corrected teal `#0f766e` (white text ≥5.4:1) and `#14b8a6` stays the decorative accent; status bar state colours, secondary/placeholder text and tags clear WCAG AA in light and dark |
| Sign in | one `admin` user, password = `api.token`; `POST /api/login` and `GET /api/logout` are registered by `EnableAerie` so standalone token-protected nodes work; `/login` serves configured `login.html` when `nvr.ui_dir` has one, otherwise the embedded `web/login.html` (which accepts only same-origin local `next` paths and falls back to `/aerie/`); Settings and Debug 401s share `redirectToLogin()` and keep `?next=`; users and roles not started |
| Live view | MSE (H.264, H.265) from memory; MPEG-1 fallback through ffmpeg; no audio or WebRTC |
| Stats, system page | camera fps and memory. Aerie adds a status bar on every page with storage, memory, disk free, totals, CPU, network, disk traffic and mesh nodes (2s serial visible-only poll, exact live labels/titles/links, red error fallback and health indicator), a React System screen (`/aerie/#/system`) and a Mesh screen (`/aerie/#/mesh`) plus the static `/aerie/mesh`. The System page shows node status and overview, memory/upload/archive/buffer cards, resource history sparklines, cameras (active recorder and Off/Moving/Recording state, queue failures, per-camera FPS history), mesh summary, storage with quota share and Other/Unused rows, local-timezone recording days and logs. `/api/stats` answers the extended shape with only camera/process FPS populated: detectors, processes, GPU/NPU, temperatures, embeddings and per-camera CPU are empty, `/api/logs/*` is a placeholder and `/api/ffprobe` is not implemented. On standalone nodes without `nvr.config` the extended endpoints are off and the page says so |
| Recording | Aerie's memory buffer and cloud upload |
| Playback, history, calendar, downloads | implemented, from memory and from `s3`, `gdrive` or `disk`; the Playback page covers deep links, DST-aware hours, shared timeline, seek-aware MSE playback, keyboard shortcuts, fullscreen, per-camera hour event counts and MP4 clip download; previews/thumbnails, exports and audio are not started |
| Retention | by age, total size and free space, set in the UI or the configuration; video without motion can go sooner (`quiet_days`). The `active_objects` mode needs object detection |
| Motion detection | implemented, gives the same boxes as the golden fixture; kept with each recording, drives the live grid and timeline. Changing it in the UI (motion tuner, mask editor) and drawing boxes are not started |
| Object detection and tracking | not started |
| Events, snapshots | kept in memory, with camera/label/zone/sub-label/score/media/time filters, sorting, `offset`/`limit` paging and `X-Total-Count` on `/api/events`, filtered `/api/events/summary`, `/api/sub_labels`, and seekable HLS VOD event clips; the Review page covers events, filters, timeline, Motion mode, previews, deep links and bulk delete. Review severity counts, reviewed state (`/api/review*`), exports and explore search are not started |
| Settings (new UI) | `/aerie/#/settings` covers Cameras, Storage, Memory and Features plus client UI preferences and read-only views of `GET /api/config`, labels, users/profile, health and version. Features keeps "What these settings add up to" and links to the Detection page. The `/aerie/#/detection` control center holds the master detection switch, detection types (built-in motion plus `/api/labels`), pipeline stage switches, per-camera switches and live activity (tiles, pipeline flow, label mix, recent detections), saved by `PUT /api/aerie/settings/extras` with `enabled`, `motion`, `detection`, `events`, `types` and `cameras`. Writes for NVR config/enrichment/mask/motion/user/notification/Plus surfaces remain 501 or absent (see below) |
| Exports, previews, birdseye | not started |
| Audio detection | not started |
| Semantic search, faces, plates, generated descriptions | not started. Scope decision: Explore (`/explore`), Export (`/export`) and Faces (`/faces`, shown by the static UI when `face_recognition.enabled`) are not part of Aerie's eight-screen React IA (Live, Events, Playback, Review, Detection, System, Mesh, Settings); `/api/faces` is a empty `{}` placeholder. No dead Faces screen is added until face recognition exists on the backend |
| PTZ, autotracking | not started |
| MQTT, web push notifications | not started |

### Review screen notes

- **Supported and implemented:** rolling Last 24 Hours default and day
  selection, `/api/events` up to the 500 event store limit, `has_clip`-agnostic
  clip playback/download with honest 404/501 errors, 30 s visibility-aware
  refresh with the New Items To Review banner (keeping timeline zoom, playhead
  and interaction state across rolling ticks), config-driven timezone/12-24h
  clock across cards, headings, drawer and the shared timeline's ticks, status,
  tooltips and ARIA, configured-timezone Today/Next day/calendar (including
  recorded-day calendar marks), config zones and camera groups, `#/review?...`
  deep links and share copy, hover/touch previews, multi-select with bulk
  delete via `DELETE /api/events/{id}`, Motion mode with per-camera
  `/api/preview` tiles and controls, mobile filter sheet and keyboard/ARIA
  support (zoom-aware keyboard cursor, day-qualified rolling hour groups,
  delete confirmation bound to its event). Opening an event builds a
  `#/playback?camera=&day=&at=` link for the Playback page to consume.
- **API-limited (shown honestly, never faked):** Alerts/Detections tabs and
  counts, reviewed state and mark-reviewed (`POST /api/reviews/viewed` 501),
  reviews delete (use events delete), exports (501), review segments
  (`/api/review` empty, `/api/review/{id}` 501), Explore/event ids, and
  server-side paging beyond 500 events per 24 hours. The shared timeline keeps
  24-hour browser-time defaults for pages that do not pass their configured
  clock; Review passes its config clock and timezone to the timeline.

## Settings coverage

The deployed settings page exposes settings surfaces (UI,
Enrichments, Camera Settings, Masks / Zones, Motion Tuner, Debug, Users,
Notifications, Plus) alongside Aerie's Cameras, Storage and Memory tabs.
The new UI at `/aerie/#/settings` now reaches all of them with URL deep links
(`?tab=cameras|storage|memory|features`, `?page=ui|enrichments|camera-settings|masks-zones|motion-tuner|debug|users|notifications|plus`, and
`?camera=<name>` for camera-scoped pages).

- **Fully functional**: Aerie Cameras, Storage (backend, file size,
  retention), Memory (memory, recording, per-camera), the Detection page
  (`/aerie/#/detection`: master detection switch, detection types, stage
  switches, per-camera switches, live activity; saved through
  `PUT /api/aerie/settings/extras` with `enabled`/`motion`/`detection`/
  `events`/`types`/`cameras`) and Features (read-only summary linking to
  Detection); the shared "What these settings add up to" summary with live
  drafts; UI preferences (`localStorage`: `autoLiveView`, `alertVideos`,
  `playbackRate`, `weekStartsOn`; Default Playback Rate applied in Playback;
  Clear All Layouts / Streaming Settings clear browser storage).
- **Read-only (GET only)**: Enrichments, Camera settings, Masks & zones,
  Motion tuner, Debug, Users, Notifications, Plus. They show values from
  `GET /api/config`, `GET /api/labels`, `GET /api/users`, `GET /api/profile`,
  `GET /api/health` and `GET /api/version`, labelled "Aerie backend does not
  support editing this yet".
- **API limitations**: `PUT /api/config`, `config/set`, user
  management writes, notification registration and Plus service calls are
  not implemented (`PUT /api/config` answers 501 "Aerie does not support this
  yet"). Model-backed object detection models and motion tuner editing,
  face/plate/semantic enrichments, multi-user auth (single `admin` whose
  password is `api.token`) and web push are not implemented. The static
  `/aerie/settings` page stays untouched and `/aerie/storage` redirects to
  `/aerie/#/settings?tab=storage`.

## Order of work

1. Object detection (ONNX) and tracking.
2. Events, snapshots, review and explore.
3. Users, config editing, exports, previews, notifications, MQTT, PTZ.
4. Enrichments: semantic search, faces, plates.

## Turning it on

```yaml
nvr:
  config: /nvr.yml       # a camera config.yml
  ui_dir: /ui            # a built static web directory
```

With `nvr.config` set, `/api/stats` answers in the extended format. Aerie's own is
always at `/api/aerie/stats`. Without it the extended stats, history,
recordings and logs routes are not registered, and the System page shows
"Not available – extended stats API is off" states instead of raw 404s.
Whole-machine CPU, network and disk counters, detectors, processes, GPU/NPU
and embeddings depend on backend collectors that are not implemented yet; on
non-Linux platforms network and disk counters are unknown and the page falls
back to Aerie's own camera + upload traffic for network.

static extra routes stay up: `/aerie/settings`, `/aerie/mesh` and the
`/aerie/storage` → `/aerie/#/settings?tab=storage` redirect. `/aerie/` serves
the React app with `Cache-Control: no-store` + `X-Frame-Options: SAMEORIGIN`
for the index, immutable caching for hashed assets and `no-cache` for other
files. Faces, Explore and Export are static-only pages and are an
explicit documented scope divergence (see `docs/UI.md`). The teal/slate
palette is an accepted intentional divergence from the blue.

`internal/nvr/defaults.json` and `testdata/golden.json` were written by
The configuration model (MIT, see LICENSE).
