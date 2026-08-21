# UI

Aerie's own web UI is the TypeScript app in `web/src`. It is served by the
same Go binary as the API, under `/aerie/`.

## Stack

| Piece | Why |
|---|---|
| **Vite** | Fast dev server with hot reload, and a small production build with hashed asset names. `base` is `/aerie/` because that is where the app is mounted. |
| **React 19** | The UI is a component tree; hooks share the polling and live-player logic between pages. |
| **TypeScript** | The API's shapes are declared in `types.ts`, so pages fail to compile when they read a field the API does not send. `tsconfig.json` is strict. |
| **Ant Design (antd)** | Layout, menu, cards, tables, modals and tags out of the box, plus a theme algorithm through `ConfigProvider`. |

## Source layout

| File | |
|---|---|
| `web/index.html` | The Vite entry page: `#root` and `src/main.tsx`. |
| `src/main.tsx` | Mounts the app: reads the theme, wraps it in antd's `ConfigProvider` and in `HashRouter`. |
| `src/App.tsx` | The shell: header with the logo and menu, and the route table. |
| `src/api.ts` | `api<T>()`, the fetch wrapper every page uses. On a 401 it goes to `/login`; other failures throw the server's `message`. |
| `src/types.ts` | The API types the pages use: `Camera` and `Event`. |
| `src/pages/Live.tsx` | The camera grid; live video for cameras running on this node. |
| `src/pages/Events.tsx` | The event table, with clip playback and delete. |
| `src/pages/Playback.tsx` | Placeholder ("This page is being built."). |
| `src/pages/Review.tsx` | Placeholder ("This page is being built."). |
| `src/pages/System.tsx` | The System page: node status and overview, memory/upload/archive/buffer cards, resource history charts, cameras, mesh summary, storage and logs, with deep-linkable views (`?view=`, `?camera=`). |
| `src/components/system/` | System panels (`CamerasPanel`, `MeshPanel`, `StoragePanel`, `LogsPanel`), the interactive `Sparkline`, shared parts and `system.css`. |
| `src/hooks/useSystem*.ts` | Poll `/api/health`, `/api/aerie/stats` and `/api/aerie/overview` (5 s while Live, paused = once), load optional extended endpoints and per-camera history, sample overview load with status, and keep System view state in the URL. |
| `src/lib/system.ts`, `src/lib/spark.ts` | System derived helpers (recorder and camera state, FPS history, storage helpers) and pure sparkline geometry. |
| `src/hooks/usePolling.ts` | Loads once and then every N milliseconds (0 = once), keeps the last value while reloading, and returns `{data, error, loading, reload}`. |
| `src/hooks/useMsePlayer.ts` | Opens the MSE websocket for a camera, feeds the fragmented MP4 into a `SourceBuffer`, trims buffered video older than ~30 s, and reconnects 2 s after a close. |
| `src/lib/format.ts` | Small display helpers: `size`, `rate`, `clock`, `count`. |
| `src/components/MsePlayer.tsx` | A `<video>` element driven by `useMsePlayer`. |
| `vite.config.ts` | React plugin, `base: "/aerie/"`, build to `dist`. |
| `tsconfig.json` | Strict TypeScript settings for `src`. |

## Build

```bash
make web            # from the repository root
```

This installs the UI packages with `npm ci` if `web/node_modules` is missing,
then runs `npm run build`, that is `tsc && vite build`, and writes the app to
`web/dist` (Vite empties the directory first).

`web/dist` is generated output and is not committed: `.gitignore` ignores it
except for `web/dist/.gitkeep`, which keeps `//go:embed all:dist` in
`web/web.go` compiling in a fresh checkout. `internal/api/nvr.go` serves the
embedded tree: `GET /aerie` redirects to `/aerie/`, and `/aerie/` is an
`http.FileServerFS` of `dist` with the prefix stripped (until the UI is built
it answers 503 saying to run `make web`). The binary therefore needs no Node
or npm at run time. `make build` runs `make web` first, and both `Dockerfile`s
build the UI in a Node stage before the Go binary.

## Routing and navigation

The app uses `HashRouter`, so the route lives in the URL fragment
(`/aerie/#/events`) and the server only ever serves static files.

| Route | Page |
|---|---|
| `/` | Live |
| `/events` | Events |
| `/playback` | Playback |
| `/review` | Review |
| `/system` | System |
| `*` | "Nothing here." |

The header menu lists those five, then **Mesh** (`/aerie/mesh`) and
**Settings** (`/aerie/settings`). Mesh and Settings are links to Aerie's Go
pages, not React routes: they leave the app and load a full page.

System sections are addressable in the hash query:
`#/system?view=overview|cameras|mesh|storage|logs` (and `&camera=<name>` to
open a camera's detail). Section and camera changes push history entries, so
Back walks through the views; the standalone node canonicalises `view=mesh` to
the overview with `replaceState`. Each view sets a document title such as
`General Stats - Aerie`, `Cameras Stats - Aerie`, `Storage Stats - Aerie` or
`Logs - Aerie`, restoring the shell title on unmount.

## Pages

- **Live** polls `GET /api/cameras` every 15 s and lays the cameras out in
  cards. A camera that is `running_here` gets an `MsePlayer`: the server sends
  fragmented MP4 over `/live/mse/api/ws?src=<camera>` and the browser plays it
  with Media Source Extensions. A camera running elsewhere shows who records
  it instead.
- **Events** shows `GET /api/events?limit=100` in a table (time, thumbnail,
  camera, label, score, state). The thumbnail is
  `/api/events/{id}/thumbnail.jpg`; **View** opens a modal playing
  `/api/events/{id}/clip.mp4`; **Delete** calls `DELETE /api/events/{id}` and
  reloads the table.
- **System** shows the node's own status from `/api/health` and
  `/api/aerie/stats` plus the node overview from
  `/api/aerie/overview`: identity/health/version/uptime tags, a Live switch
  (5 s polling, paused = once), Refresh now with a loading spinner and "Last
  refreshed" timestamp, memory/upload/archive/buffer cards, resource history
  sparklines (memory, CPU, upload, camera FPS, network, disk I/O, buffer,
  pending upload) with hover/focus readouts and 5 min min/max summaries, and the
  Cameras, Mesh, Storage and Activity & logs panels. Cameras show the active recorder (`active || owner`),
  Off/Moving/Recording/Not connected state, per-camera queue failures and
  `queue.last_error` without expanding, and expanded detail with buffer, queue,
  archive and per-camera FPS history from `/api/stats/history`. Storage computes
  each camera's share of the quota total and adds Other (quota used outside
  recordings) and Unused rows; recording days are requested in the browser's
  local timezone. When the platform does not measure machine CPU or network
  counters (`-1`), the CPU and Network tiles fall back to Aerie's own CPU and
  camera/upload traffic and say so. Optional extended endpoints are probed;
  on a standalone node without `nvr.config` the page shows one honest
  "Not available – extended stats API is off" notice instead of raw 404s.
- **Playback** and **Review** are placeholders.

## Theming

`main.tsx` picks dark or light in this order: `localStorage["aerie-ui-theme"]`,
then the `aerie-ui-theme` key, then `prefers-color-scheme`. The
value is passed to antd's `ConfigProvider` as `darkAlgorithm` or
`defaultAlgorithm`, with `colorPrimary` set to `#0aac8b`.

## Endpoints used

| Page | Endpoint |
|---|---|
| Live | `GET /api/cameras` (polled every 15 s) |
| Live | websocket `/live/mse/api/ws?src=<camera>` (fragmented MP4, not JSON) |
| Events | `GET /api/events?limit=100` |
| Events | `DELETE /api/events/{id}` |
| Events | `GET /api/events/{id}/thumbnail.jpg`, `GET /api/events/{id}/clip.mp4` |
| System | `GET /api/health`, `GET /api/aerie/stats`, `GET /api/aerie/overview` (polled every 5 s while Live; paused = once) |
| System (extended API, optional) | `GET /api/version`, `GET /api/stats`, `GET /api/stats/history`, `GET /api/recordings/summary?timezone=<IANA>`, `GET /api/recordings/storage`, `GET /api/logs/aerie` |
| Playback, Review | none |

All JSON requests go through `api()` in `api.ts`.

System API limitations:

- Processes, detectors, GPU/NPU usage, temperatures and embeddings are not
  collected: `/api/stats` returns empty `{}` maps for `detectors`,
  `cpu_usages`, `gpu_usages`, `npu_usages`, `processes`, `embeddings`,
  `bandwidth_usages` and `service.temperatures`. Only per-camera `camera_fps`
  and `process_fps` are populated, which feeds the aggregate and per-camera FPS
  history. Per-camera CPU series and `/api/ffprobe` camera info are not shown
  because the API cannot answer them.
- `/api/logs/aerie` (and all `/api/logs/*`) returns the fixed placeholder line
  "Aerie logs to its standard error; see docker logs." The node log panel shows
  that and explains it; real log capture needs a backend change.
- Without `nvr.config`, the extended routes (`/api/version`,
  `/api/stats/history`, `/api/recordings/summary`, `/api/recordings/storage`,
  `/api/logs/aerie`) are not registered and `/api/stats` serves Aerie's own
  status shape. The page detects this and shows unified unavailable states
  rather than treating the status shape as extended stats.
- On non-Linux platforms `net_in`, `net_out`, `disk_read` and `disk_write` are
  `-1` (unknown). Network falls back to Aerie camera rates in and upload rate
  out, labelled "Aerie traffic (camera + upload rates)"; whole-machine disk I/O
  remains "not measured on this platform".
