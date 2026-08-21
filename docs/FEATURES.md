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
| Stats, system page | the TS System page shows node status and overview, memory/upload/archive/buffer cards, resource history sparklines, cameras (active recorder and Off/Moving/Recording state, queue failures, per-camera FPS history), mesh summary, storage with quota share and Other/Unused rows, local-timezone recording days and logs. `/api/stats` answers shape with only camera/process FPS populated: detectors, processes, GPU/NPU, temperatures, embeddings and per-camera CPU are empty, `/api/logs/*` is a placeholder and `/api/ffprobe` is not implemented. On standalone nodes without `nvr.config` the extended endpoints are off and the page says so. The static `/aerie/mesh` page remains as a separate surface; the status bar is a separate shell gap |
| Recording | Aerie's memory buffer and cloud upload |
| Playback, history, calendar, downloads | implemented, from memory and from `s3`, `gdrive` or `disk`; no audio |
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
always at `/api/aerie/stats`. Without it the extended stats, history,
recordings and logs routes are not registered, and the System page shows
"Not available – extended stats API is off" states instead of raw 404s.
Whole-machine CPU, network and disk counters, detectors, processes, GPU/NPU
and embeddings depend on backend collectors that are not implemented yet; on
non-Linux platforms network and disk counters are unknown and the page falls
back to Aerie's own camera + upload traffic for network.

`internal/nvr/defaults.json` and `testdata/golden.json` were written by
Aerie's configuration model (MIT, see LICENSE).
