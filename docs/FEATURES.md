# Feature status

Aerie is a cloud-first, self-hosted NVR: camera video is buffered in memory
and uploaded to cloud or network storage, and nodes form a leaderless mesh
that shares the camera pool. Built-in face detection, the face library,
people tracking/counting and camera groups run on the same node.

This page tracks what is implemented, what is read-only or API-limited, and
what is still planned. Routes that are not implemented answer `501`, or an
empty list where the truthful answer is "none". Unimplemented switches show as
off.

| Area | State |
|---|---|
| NVR config parsing (`nvr.config`), defaults, camera inheritance | implemented; validated against the golden fixture in `internal/nvr/testdata` |
| Config validation, saving from the UI | not started; settings saved from the UI persist in `node.settings_file` |
| Web UI | Aerie's React + Ant Design UI at `/aerie/` has nine screens (Live, Events, Playback, Review, Detection, Faces, System, Mesh, Settings), a fixed 52px rail (drawer under 992px), opaque header, theme menu (Light/Dark/System, pre-paint anti-FOUC), sign-out control, styled 404/ErrorBoundary and a fixed 32px bottom status bar. A static web UI can also be served from `nvr.ui_dir` at `/` |
| Sign in | one `admin` user, password = `api.token`; `POST /api/login` and `GET /api/logout` are registered by `EnableAerie` so standalone token-protected nodes work; `/login` serves `login.html` from `nvr.ui_dir` when present, otherwise the app's own sign-in page (which follows only same-origin local `next` paths and falls back to `/aerie/`); Settings and Debug 401s share `redirectToLogin()` and keep `?next=`; users and roles not started |
| Live view | MSE (H.264, H.265) from memory; MPEG-1 fallback through ffmpeg; no audio or WebRTC |
| Stats, system page | camera fps, memory and an overview API. Aerie has a status bar on every page with storage, memory, disk free, totals, CPU, network, disk traffic and mesh nodes (2s serial visible-only poll, live labels/titles/links, red error fallback and health indicator), a System screen (`/aerie/#/system`) and a Mesh screen (`/aerie/#/mesh`) plus static `/aerie/mesh`. The System page shows node status and overview, memory/upload/archive/buffer cards, resource history sparklines, cameras (active recorder and Off/Moving/Recording state, queue failures, per-camera FPS history), mesh summary, storage with quota share and Other/Unused rows, local-timezone recording days and logs. `/api/stats` answers in the extended stats format with camera/process FPS populated; detectors, processes, GPU/NPU, temperatures, embeddings and per-camera CPU are empty, `/api/logs/*` is a placeholder and `/api/ffprobe` is not implemented. On nodes without `nvr.config` the extended endpoints are off and the page says so |
| Recording | Aerie's memory buffer and cloud upload |
| Playback, history, calendar, downloads | implemented from memory and from `s3`, `gdrive` or `disk`; the Playback page covers deep links, DST-aware hours, shared timeline, seek-aware MSE playback, keyboard shortcuts, fullscreen, per-camera hour event counts and MP4 clip download; previews/thumbnails, exports and audio are not started |
| Retention | by age, total size and free space, set in the UI or the configuration; video without motion can go sooner (`quiet_days`). The `active_objects` mode needs object detection |
| Motion detection | implemented; kept with each recording, drives the live grid and timeline. Changing it in the UI (motion tuner, mask editor) and drawing boxes are not started |
| Object detection and tracking | motion boxes feed the detector/tracker pipeline and become tracked events; a pluggable model backend is not wired up yet |
| Graphics cards | ffmpeg decodes for motion and the MPEG-1 live view, and encodes `preset-record-h264`, on NVIDIA (CUDA), AMD or Intel (VAAPI), with a fall back to the CPU; off by default. The object detector can use NVIDIA and AMD through ONNX Runtime. See [GPU.md](GPU.md) |
| Faces, people counter, camera groups | implemented in Go (`internal/faces`): face detection, embeddings, a face library of known/unknown people, face links and filters on events, people counting per camera and per camera group (off by default), and configurable camera groups. See [FACES.md](FACES.md). The React Faces screen (`/aerie/#/faces`) adds the library, search, enrollment, rename/delete and a person view with live camera tiles, chronologically sorted recordings, clip playback/download and Playback/Events links; Events can filter by `face=<person_id>` |
| Events, snapshots | kept in memory, with camera/label/zone/sub-label/score/face/media/time filters, sorting, `offset`/`limit` paging and `X-Total-Count` on `/api/events`, filtered `/api/events/summary`, `/api/sub_labels`, and seekable HLS VOD event clips; the Review page covers events, filters, timeline, Motion mode, previews, deep links and bulk delete. Review severity counts, reviewed state (`/api/review*`), exports and explore search are not started |
| Settings | `/aerie/#/settings` covers Cameras (rename, manual add by URL, discovery), Storage, Memory and Features plus client UI preferences and read-only views of `GET /api/config`, labels, users/profile, health and version. Features keeps "What these settings add up to" and links to the Detection page. The `/aerie/#/detection` control center holds the master detection switch, sensitivity thresholds (motion, detection boxes and people counting/faces), the people counter toggle, camera groups, detection types (built-in motion plus `/api/labels`), pipeline stage switches, per-camera switches and live activity (tiles, pipeline flow, label mix, recent detections, live per-camera and group people counts), saved by `PUT /api/aerie/settings/extras` with `enabled`, `motion`, `detection`, `events`, `people`, `types`, `cameras`, `groups` and `sensitivity` (including `face_min_size`, `people_min_similarity`, `people_window_seconds`); `GET /api/aerie/people` supplies the live people counts. Writes for config/enrichment/mask/motion/user/notification/Plus surfaces remain 501 or absent (see below) |
| Exports, previews, birdseye | not started |
| Audio detection | not started |
| Face library and people counter | implemented: Go face library API (`GET /api/aerie/faces`, `GET /api/aerie/faces/{id}`, thumbnail, `POST /api/aerie/faces` enroll/name with a photo or `face_id`, `PUT` rename, `DELETE`), live people counts (`GET /api/aerie/people`) and Detection people/group/face-sensitivity settings (`people`, `groups`, `sensitivity.face_min_size`, `people_min_similarity`, `people_window_seconds`). The React Faces page (`/aerie/#/faces`, `?person=<id>` or `/faces/<id>`) shows the library with search, add (photo upload), rename, delete and a person view with live camera tiles, recordings newest first, clip playback/download, snapshot, Playback/Events links and honest empty/error states. Events can filter by `face=<person_id>`; events may expose a `faces` array |
| Semantic search, license plates, generated descriptions | not started. `/api/faces` is an empty `{}` placeholder; the face library uses `/api/aerie/faces`. Explore (`/explore`) and Export (`/export`) are not part of Aerie's nine-screen React IA (Live, Events, Playback, Review, Detection, Faces, System, Mesh, Settings) |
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

The Settings page has Aerie's Cameras, Storage, Memory and Features tabs plus
client UI preferences and read-only views of the remaining configuration
sections (UI, Enrichments, Camera Settings, Masks / Zones, Motion Tuner, Debug,
Users, Notifications, Plus). Every view has a URL deep link
(`?tab=cameras|storage|memory|features`, `?page=ui|enrichments|camera-settings|masks-zones|motion-tuner|debug|users|notifications|plus`, and `?camera=<name>` for camera-scoped pages).

- **Fully functional**: Aerie Cameras, Storage (backend, file size,
  retention), Memory (memory, recording, per-camera), the Detection page
  (`/aerie/#/detection`: master detection switch, sensitivity presets and
  people/faces thresholds, people counter toggle and live counts, camera
  groups, detection types, stage switches, per-camera switches, live
  activity; saved through `PUT /api/aerie/settings/extras` with
  `enabled`/`motion`/`detection`/`events`/`people`/`types`/`cameras`/
  `groups`/`sensitivity`), the Faces page (`/aerie/#/faces`: library, search,
  add/rename/delete, person live streams and recordings) and Features
  (read-only summary linking to Detection); the shared "What these settings
  add up to" summary with live drafts; UI preferences (`localStorage`:
  `autoLiveView`, `alertVideos`, `playbackRate`, `weekStartsOn`; Default
  Playback Rate applied in Playback; Clear All Layouts / Streaming Settings
  clear browser storage).
- **Read-only (GET only)**: Enrichments, Camera settings, Masks & zones,
  Motion tuner, Debug, Users, Notifications, Plus. They show values from
  `GET /api/config`, `GET /api/labels`, `GET /api/users`, `GET /api/profile`,
  `GET /api/health` and `GET /api/version`, labelled "Aerie backend does not
  support editing this yet".
- **API limitations**: `PUT /api/config`, config writes, user management
  writes, notification registration and Plus service calls are not supported
  (`PUT /api/config` answers 501 "Aerie does not support this yet").
  Model-backed object detection models, motion tuner editing, face/plate/semantic
  enrichments beyond the Go face library, multi-user auth (single `admin` whose
  password is `api.token`) and web push are not implemented. The static
  `/aerie/settings` page stays available and `/aerie/storage` redirects to
  `/aerie/#/settings?tab=storage`.

## Order of work

1. Object detection (ONNX) and tracking.
2. Dedicated Faces and People screens, review and explore.
3. Users, config editing, exports, previews, notifications, MQTT, PTZ.
4. Enrichments: semantic search, plates (the face library is implemented).
## Turning it on

```yaml
nvr:
  config: /nvr.yml       # an NVR config.yml
  ui_dir: /ui            # a built static web directory
```

With `nvr.config` set, `/api/stats` answers in the extended stats format.
Aerie's own is always at `/api/aerie/stats`. Without it the extended stats,
history, recordings and logs routes are not registered, and the System page
shows "Not available - extended stats API is off on this node." states instead
of raw 404s. Whole-machine CPU, network and disk counters, detectors,
processes, GPU/NPU and embeddings depend on backend collectors that are not
implemented yet; on non-Linux platforms network and disk counters are unknown
and the page falls back to Aerie's own camera + upload traffic for network.

Static routes stay available: `/aerie/settings`, `/aerie/mesh` and the
`/aerie/storage` → `/aerie/#/settings?tab=storage` redirect. `/aerie/` serves
the React app with `Cache-Control: no-store` + `X-Frame-Options: SAMEORIGIN`
for the index, immutable caching for hashed assets and `no-cache` for other
files. Explore and Export are not part of the current UI; face detection, the
face library, the React Faces screen and people counting are available through
`/api/aerie/faces`, `/api/aerie/people` and `/aerie/#/faces` (see
[FACES.md](FACES.md)).

`internal/nvr/defaults.json` and `internal/nvr/testdata/golden.json` are the
default and expected configuration documents used by the `internal/nvr` tests.
