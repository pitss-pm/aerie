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
| `src/pages/Review.tsx` | Review: rolling Last 24 Hours or a chosen day, filters, timeline, event cards, Motion mode, detail drawer, share/deep links, multi-select and bulk delete. Components live in `src/components/review/`, polling in `src/hooks/useReviewDay.ts`, pure helpers in `src/lib/review.ts`. |
| `src/pages/System.tsx` | Placeholder ("This page is being built."). |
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
- **Review** opens on a rolling **Last 24 Hours** window (a day can be picked
  from the calendar, with a reset back to the rolling window). It loads all
  events up to the node's 500 event limit, polls events and motion every 30 s
  while visible, and shows **New Items To Review** when new event ids arrive.
  Filters (cameras, labels, zones, search, camera groups) come from
  `/api/config`, `/api/cameras`, `/api/labels` and observed events; zones match
  either entered or current zones client-side. The shared timeline shows motion
  bins and event spans with zoom, minimap, selection and a draggable handlebar.
  Cards show a loading thumbnail, clip affordance, 500 ms hover preview (a
  right swipe on touch) and multi-select for bulk delete; Export and Mark
  reviewed are disabled with an honest note because the node answers 501 for
  those endpoints. **Motion** mode shows per-camera preview tiles from
  `/api/preview` ("No Preview Found" when no recording covers the segment),
  playback controls (play/pause, 4–16× speed, next/previous motion, seek,
  motion-only) and opens Playback URLs. The event drawer probes the clip
  endpoint instead of trusting `has_clip`, and offers downloads, Open in
  playback, Copy link and Prev/Next (also with arrow keys, Esc closes and
  focus returns to the card). Filtering, range, mode and the open event live in
  the `#/review?...` hash for sharing and refresh. Settings from `/api/config`
  (`ui.timezone`, `ui.time_format`, camera zones and groups) drive day bounds,
  clock format and options. Alerts/Detections severity counts, reviewed state
  and exports remain API-limited (see `docs/FEATURES.md`).
- **Playback** and **System** are placeholders.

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
| Playback, System | none |
| Review | `GET /api/events?limit=500&after=&before=` (cameras/labels filters), `GET /api/events/{id}`, `DELETE /api/events/{id}` |
| Review | `GET /api/review/activity/motion?scale=300` and `scale=15`, `GET /api/recordings/summary?timezone=`, `GET /api/config`, `GET /api/cameras`, `GET /api/labels` |
| Review | `GET /api/preview/{camera}/start/{start}/end/{end}`, `GET /api/events/{id}/clip.mp4`, `snapshot.jpg`, `thumbnail.jpg` |

All JSON requests go through `api()` in `api.ts`.
