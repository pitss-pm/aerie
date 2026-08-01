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
| Web UI | serves the static UI from `nvr.ui_dir`; React UI at `/aerie/` |
| Sign in | one `admin` user, password = `api.token`; users and roles not started |
| Live view | MSE (H.264, H.265) from memory; MPEG-1 fallback through ffmpeg; no audio or WebRTC |
| Stats, system page | camera fps and memory. Aerie adds a status bar with storage, CPU, network and disk traffic, and a mesh page (`/aerie/mesh`); GPU and process figures not started |
| Recording | Aerie's memory buffer and cloud upload |
| Playback, history, calendar, downloads | implemented, from memory and from `s3`, `gdrive` or `disk`; the Playback page covers deep links, DST-aware hours, shared timeline, seek-aware MSE playback, keyboard shortcuts, fullscreen, per-camera hour event counts and MP4 clip download; previews/thumbnails, exports and audio are not started |
| Retention | by age, total size and free space, set in the UI or the configuration; video without motion can go sooner (`quiet_days`). `active_objects` mode needs object detection |
| Motion detection | implemented, gives the same boxes as the golden fixture; kept with each recording, drives the live grid and timeline. Changing it in the UI (motion tuner, mask editor) and drawing boxes are not started |
| Object detection and tracking | not started |
| Events, snapshots | kept in memory, from motion boxes or a detection model; review and explore not started |
| Exports, previews, birdseye | not started |
| Audio detection | not started |
| Semantic search, faces, plates, generated descriptions | not started |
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

`internal/nvr/defaults.json` and `testdata/golden.json` were written by
Aerie's configuration model (MIT, see LICENSE).
