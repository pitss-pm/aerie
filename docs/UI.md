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
- **Events** lists events from `GET /api/events` with server-side filtering
  (camera or camera group, label, zone, sub-label, min/max score, clip and
  snapshot flags, time range), sorting and paging (`offset`/`limit` with
  `X-Total-Count`), so every retained event is reachable. Filters, sort, page,
  view (`table`/`grid`/`summary`), column count and the open event live in the
  hash and the view preference is kept in `localStorage`. Thumbnails are
  `/api/events/{id}/thumbnail.jpg` with metadata tooltips, score/label/time
  overlays and a muted hover preview; the activity calendar reads
  `/api/events/summary` and `/api/recordings/summary` for day markers, and
  `/api/sub_labels` and `config.camera_groups` fill the filter choices. Live
  updates arrive on the `/ws` `events` topic with focus refresh and a 10 second
  poll as fallback, and a pill counts new events. **View** opens the detail
  drawer: snapshot, a seekable HLS clip from
  `/vod/{camera}/start/{from}/end/{to}/index.m3u8` (falling back to the MP4
  download stream with a warning when VOD is unavailable), metadata,
  downloads, copy link, **Open in Playback** (`#/playback?camera=&day=&at=`),
  previous/next and a styled delete confirmation. Times follow `ui` in
  `/api/config` (`time_format`, `timezone`, `date_style`, `time_style`).
- **Playback**, **Review** and **System** are placeholders.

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
| Events | `GET /api/events` (`cameras`/`groups`/`labels`/`zones`/`sub_labels`, `after`, `before`, `min_score`, `max_score`, `has_clip`, `has_snapshot`, `sort`, `offset`, `limit`; `X-Total-Count`) |
| Events | `GET /api/events/{id}`, `/thumbnail.jpg`, `/snapshot.jpg`, `/clip.mp4`, `DELETE /api/events/{id}` |
| Events | `GET /api/events/summary`, `/api/recordings/summary`, `/api/cameras`, `/api/labels`, `/api/sub_labels`, `/api/config` |
| Events | `GET /vod/{camera}/start/{from}/end/{to}/index.m3u8` (plus `/media/...` segments) |
| Events | websocket `/ws` (`events` topic) |
| Playback, Review, System | none |

All JSON requests go through `api()` in `api.ts`.
