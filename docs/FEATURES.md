# NVR feature

Aerie is a cloud-first, self-hosted NVR written in Go, with recordings held
in memory and stored in the cloud. The API has 108 routes.
It is implemented entirely in Go.

Anything not implemented answers `501`, or an empty list where the truthful answer
is "none". Switches that are not implemented show as off.

| Area | State |
|---|---|
| `config.yml` parsing, defaults, camera inheritance | implemented; validated against the golden fixture in `internal/nvr/testdata` |
| Config validation, saving from the UI | not started |
| Web UI | Aerie's own React + Ant Design UI at `/aerie/` with seven screens (Live, Events, Playback, Review, System, Mesh, Settings), a fixed 52px rail (drawer under 992px), opaque header, theme menu (Light/Dark/System with pre-paint anti-FOUC and `aerie-ui-theme` JSON interop), sign-out control, styled 404/ErrorBoundary and a fixed 32px bottom status bar. The static UI still runs unmodified from `nvr.ui_dir` at `/`. Palette is the approved new-UI slate + teal (`#14b8a6`), an accepted divergence from the blue (`#4d6ef5`/`#257de0`) |
| Sign in | one `admin` user, password = `api.token`; `POST /api/login` and `GET /api/logout` are registered by `EnableAerie` so standalone token-protected nodes work; `/login` serves configured `login.html` when `nvr.ui_dir` has one, otherwise the embedded `web/login.html`; users and roles not started |
| Live view | MSE (H.264, H.265) from memory; MPEG-1 fallback through ffmpeg; no audio or WebRTC |
| Stats, system page | camera fps and memory. Aerie adds a status bar on every page with storage, memory, disk free, totals, CPU, network, disk traffic and mesh nodes (2s serial visible-only poll, exact live labels/titles/links, red error fallback and health indicator), a React System screen (`/aerie/#/system`) and a Mesh screen (`/aerie/#/mesh`) plus the static `/aerie/mesh`; GPU and process figures not started |
| Recording | Aerie's memory buffer and cloud upload |
| Playback, history, calendar, downloads | implemented, from memory and from `s3`, `gdrive` or `disk`; no audio |
| Retention | by age, total size and free space, set in the UI or the configuration; video without motion can go sooner (`quiet_days`). `active_objects` mode needs object detection |
| Motion detection | implemented, gives the same boxes as the golden fixture; kept with each recording, drives the live grid and timeline. Changing it in the UI (motion tuner, mask editor) and drawing boxes are not started |
| Object detection and tracking | not started |
| Events, snapshots | kept in memory, from motion boxes or a detection model; review and explore not started |
| Exports, previews, birdseye | not started |
| Audio detection | not started |
| Semantic search, faces, plates, generated descriptions | not started. Scope decision: Explore (`/explore`), Export (`/export`) and Faces (`/faces`, shown by the static UI when `face_recognition.enabled`) are not part of Aerie's seven-screen React IA; `/api/faces` is a empty `{}` placeholder. No dead Faces screen is added until face recognition exists on the backend |
| PTZ, autotracking | not started |
| MQTT, web push notifications | not started |

## Order of work

1. Object detection (ONNX) and tracking.
2. Events, snapshots, review and explore.
3. Users, config editing, exports, previews, notifications, MQTT, PTZ.
4. Enrichments: semantic search, faces, plates.

## Turning it on

```yaml
nvr:
  config: /nvr.yml   # an NVR config.yml
  ui_dir: /ui            # a built static web directory
```

With `nvr.config` set, `/api/stats` answers in the extended format. Aerie's own is
always at `/api/aerie/stats`.

static extra routes stay up: `/aerie/settings`, `/aerie/mesh` and the
`/aerie/storage` → `/aerie/#/settings?tab=storage` redirect. `/aerie/` serves
the React app with `Cache-Control: no-store` + `X-Frame-Options: SAMEORIGIN`
for the index, immutable caching for hashed assets and `no-cache` for other
files. Faces, Explore and Export are static-only pages and are an
explicit documented scope divergence (see `docs/UI.md`). The teal/slate
palette is an accepted intentional divergence from the blue.

`internal/nvr/defaults.json` and `testdata/golden.json` were written by
Aerie's configuration model (MIT, see LICENSE).
