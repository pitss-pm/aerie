# UI

Aerie's own web UI is the TypeScript app in `web/src`. It is served by the
same Go binary as the API, under `/aerie/`. A node with `nvr.ui_dir` set can
also serve a static UI at `/`; Aerie's React app is always at `/aerie/`.

## Stack

| Piece | Why |
|---|---|
| **Vite** | Fast dev server with hot reload, and a small production build with hashed asset names. `base` is `/aerie/` because that is where the app is mounted. |
| **React 19** | The UI is a component tree; hooks share the polling and live-player logic between pages. |
| **TypeScript** | API shapes are declared in `types.ts` and the hooks, so pages fail to compile when they read a field the API does not send. `tsconfig.json` is strict. |
| **Ant Design (antd)** | Layout, drawer, dropdown, cards, tables, modals and tags out of the box, plus a theme algorithm through `ConfigProvider`. |

## Source layout

| File | |
|---|---|
| `web/index.html` | The Vite entry page: `#root`, `theme-color` metas and an inline pre-paint theme script, then `src/main.tsx`. |
| `src/main.tsx` | Mounts the app: `ThemeProvider` → `HashRouter` → `App`. |
| `src/App.tsx` | The shell: skip link, 52px icon rail (or hamburger + drawer under 992px), opaque 48px header with theme menu and sign out, scrolling content pane, routes, `ErrorBoundary`, `NotFound` and `StatusBar`. |
| `src/theme.tsx` | Theme provider: parses `aerie-ui-theme` (plain mode or JSON theme value), follows `prefers-color-scheme` in `system` mode, writes `data-theme`/`color-scheme` and antd tokens (`themeTokens()`: contrast-corrected primary teal `#0f766e`, accessible semantic colours, secondary/description/placeholder text tokens, slate surfaces, `Layout.headerHeight: 48`). |
| `src/styles.css` | Shell CSS (frame, rail, header, drawer, skip link, theme menu, status bar, light/dark CSS variables, contrast-corrected status/tag colours) and page styles shared with Live. |
| `src/hooks/useRouteLocationKey.ts`, `src/hooks/useDocumentTitle.ts` | Router location change key for pages that keep view state in the URL query (so in-app `Link` navigation resyncs them) and the StrictMode-safe per-page `document.title` hook. |
| `src/components/StatusBar.tsx` | Fixed 32px bottom bar on every page: up to ten live items, right-side health indicator, 2s serial overview poll paused while hidden. |
| `src/components/PersonCount.tsx` | The person icon and number for the people the object detector sees: on each Live camera and on each camera group's header (the Live wall is split by the camera groups of the Detection settings, with the rest under "Ungrouped"). A group counts a person once across its cameras, matched by appearance (cameras of one machine, with the re-identification model) or by a named face; where people cannot be matched it shows the fewest there can be, with `+` when there may be more. |
| `src/lib/statusbar.ts` | Pure status bar formatting/model helpers: `barSize`, `barRate`, `barPair`, `statusbarModel`, `statusbarHealthy`. |
| `src/components/NotFound.tsx` | Styled 404 (`Result` + "Go to Live"), updates `document.title`. |
| `src/components/ErrorBoundary.tsx` | Render-error fallback with a Reload action so a page error never blanks the shell. |
| `src/api.ts` | `api<T>()` fetch wrapper, `redirectToLogin()` (one redirect for concurrent 401s, keeps `?next=`), `loginUrl()`. |
| `src/types.ts` | Shared API types: `Camera`, `Event`. |
| `src/pages/Live.tsx` | The camera wall, live MSE video for cameras on this node, filters, density, snapshot/expand controls. |
| `src/pages/Events.tsx` | Event table/cards with filters, sorting, paging, detail drawer and delete. |
| `src/pages/Playback.tsx` | Day timeline with recordings, motion and events, and the player. |
| `src/pages/Review.tsx` | Review: rolling Last 24 Hours or a chosen day, filters, timeline, event cards, Motion mode, detail drawer, share/deep links, multi-select and bulk delete. Components live in `src/components/review/`, polling in `src/hooks/useReviewDay.ts`, pure helpers in `src/lib/review.ts`. |
| `src/pages/System.tsx` | Node status, health, overview metrics/charts, cameras, mesh, storage and logs. |
| `src/pages/mesh/Mesh.tsx` | Mesh overview: summary, wire map, node cards, links/cameras/queues/uploads tables. |
| `src/pages/detection/*` | Detection control center: master switch, sensitivity presets/thresholds (motion, detection and people counting/faces), detection types, pipeline stages, per-camera detection, people counter (live per-camera counts and group totals) and camera groups, plus live activity. Data hooks in `useDetection.ts`, pure draft/activity/sensitivity/group model in `model.ts`, panels in `ActivityPanels.tsx`, styles in `detection.css`. |
| `src/pages/faces/*` | Face library and person view: library hero/stats/search, person cards with add (photo upload), rename and delete, and the person view with live streams (`MsePlayer`) above recordings (clip modal, downloads, snapshot, Playback/Events links). Data hooks in `useFaces.ts`, pure helpers in `model.ts`, dialogs in `FaceDialogs.tsx`, styles in `faces.css`. |
| `src/pages/Settings.tsx` + `src/pages/settings/*` | Cameras, Storage, Memory and Features tabs (with discovery, retention and per-camera settings; Features links to the Detection page). |
| `src/hooks/usePolling.ts` | Loads once and polls every N ms (0 = once); optional `serial` (wait for settlement, no overlap) and `pauseWhenHidden` (skip while hidden, refresh at once when visible); keeps the last value while reloading. |
| `src/hooks/useSystemOverview.ts` | Overview types (`Overview`, `OverviewNode`, `NodeLoad`, ...) and a 5s overview poll used by System. |
| `src/hooks/useSystemStatus.ts`, `useSystemDetails.ts`, `useSystemSeries.ts` | System page status/health, optional extended stats endpoints and chart series. |
| `src/hooks/useLiveCameras.ts` | Cameras (10s) and overview figures (4s while cameras exist) for Live. |
| `src/hooks/useMsePlayer.ts`, `useHlsPlayer.ts`, `useFullscreen.ts` | Media playback and fullscreen helpers. |
| `src/hooks/usePlaybackDay.ts`, `useReviewDay.ts`, `useSystemView.ts` | Playback/Review day data and System URL-view state. |
| `src/lib/format.ts`, `live.ts`, `review.ts`, `playback.ts`, `system.ts`, `spark.ts` | Display helpers and page logic. |
| `src/components/*` | `MsePlayer`, `PlaybackPlayer`, `PlaybackTimeline`, `PlaybackHours`, `LiveCameraCard`, `LiveCameraModal`, `review/*`, `system/*`. |
| `src/pages/login/Login.tsx` | The sign-in page: the app served at `/login` when `nvr.ui_dir` has no `login.html`, shown without the shell. |
| `web/menu.js`, `web/logo.svg` | The script that adds Aerie's links, settings and status bar to a UI served from `nvr.ui_dir`, and the logo. |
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
embedded tree under `GET /aerie/` with `http.FileServerFS` wrapped with the
deployed cache/frame policy: `index.html` is `Cache-Control: no-store` +
`X-Frame-Options: SAMEORIGIN`, hashed `assets/*` are
`public, max-age=31536000, immutable`, other files are `no-cache` (including
404s). Until the UI is built `/aerie/` answers 503 saying to run `make web`.
`GET /aerie` redirects to `/aerie/`. The binary therefore needs no Node or npm
at run time. `make build` runs `make web` first, and both `Dockerfile`s build
the UI in a Node stage before the Go binary.

## Shell

- **Frame:** the app is a fixed viewport frame (`100dvh`, no body scroll). On
  desktop (≥ 992px) a fixed 52px icon rail on the left holds the logo and nine
  tooltip-labeled icon links (Live, Events, Playback, Review, Detection, Faces,
  System, Mesh, Settings). Under 992px the rail is replaced by a hamburger
  in the header and an antd `Drawer` with the same labeled links. The header
  is an opaque 48px bar (`--header-bg`), so scrolled content never shows
  through it. Only the content pane scrolls; navigating resets its scroll
  position to the top. The fixed 32px status bar stays visible at the bottom.
- **Accessibility:** skip link ("Skip to content", HashRouter-safe: focuses
  `#main` without touching the hash), `<nav aria-label="Main navigation">` in
  the rail and drawer, `aria-current="page"` on the active link, hamburger
  `aria-expanded`/`aria-controls`, visible focus rings, labeled theme menu and
  status bar `role="status" aria-live="off" aria-label="System status"`.
- **Theme control:** the header button (`aria-label="Theme: <mode>. Change
  theme"`, `aria-haspopup="menu"`) opens a menu with Light, Dark and System,
  then the accents, with a check mark on the current mode and accent.
- **Sign out:** the header has a sign-out link to `/api/logout`, which clears
  the session cookie and 303s to `/login`.
- **Status bar:** on every page, in this exact order: Storage (`<name> <used> of <total> ↑
  <rate>` or `<name>: uploads failing` red; compact `<name> <pct>%`),
  Memory (`Mem <used>/<budget>`), Disk free (`Disk <free> free`, red under
  5%), Totals (`Total ↓<received> ↑<sent>`), CPU (`CPU <n>%`),
  Temperature (`Temp <n> °C`, red from 85 °C), Battery (`Battery <n>%`, `⚡`
  while plugged in, red at 15% or less when not), Net (`Net ↓
  <down> ↑ <up> <unit>`), Disk I/O (`Disk read <r> write <w> <unit>`),
  Address (`IP <address>`, the wired one first; all are in the tooltip), Wi-Fi
  (a button that opens the network chooser, only while the node has a Wi-Fi
  card and a wired connection), Clients (`<n> client(s)`: addresses that used
  the UI or API in the last 15 s) and
  Mesh (`<n> node(s)`). Compact labels under 640px: `Mem`, `Disk`, `CPU `,
  `Total `, `Net ` and `Disk read … write …` become `747 MB/5 GB`, `6 GB
  free`, `18%`, `Σ…`, `↓… ↑… <unit>`, `R… W… <unit>`, `1`. Each item has
  `title` and `aria-label` equal to its tooltip and a 14px `aria-hidden` SVG
  icon; items hide when their data is absent. Size formatting is 1-decimal TB,
  whole GB, rounded MB; rates are 1-decimal MB/s or whole KB/s; pairs switch
  to MB/s together at 100 KB/s. Links are SPA routes:
  storage → `#/settings?tab=storage`, memory → `#/settings?tab=memory`,
  everything else → `#/mesh`. On failure (non-401) the storage slot shows red
  "Aerie does not answer" with title "Trying again" and recovers on the next
  poll. The right side shows a green "System is healthy" (compact "Healthy")
  indicator driven by `/api/health`, the overview poll and storage/memory
  critical flags; otherwise "System needs attention" (compact "Attention").
  The bar polls `GET /api/aerie/overview` every 2s serially, pauses while
  `document.hidden`, and refreshes immediately when the tab becomes visible
  again. State colours clear WCAG AA 4.5:1 for the small bar text in both
  themes: light Healthy `#15803d`, warning `#b45309` and bad `#b91c1c` on
  `#f5f5f5`; dark `#4ade80`, `#fbbf24` and `#eb6263` on `#111a2b`.
- **Auth and 401s:** `POST /api/login` and `GET /api/logout` are registered by
  `EnableAerie`, so a standalone token-protected node has them even without
  `nvr.config`. `/login` serves a `login.html` from
  `nvr.ui_dir` when present, otherwise the app's sign-in page
  (posts JSON `{user:"admin", password:<api.token>}` to `/api/login`, shows
  401/429 errors, honours a safe local `?next=` path, and links back to
  `/aerie/`). The sign-in page and the redirects to it share `safeNextPath()` in `api.ts`, which accepts
  only same-origin absolute paths: a single leading slash, no backslash or
  control characters, no protocol-relative or foreign origin, and never
  `/login…`; anything else falls back to `/aerie/`. `api()`,
  `useSystemDetails`, `lib/live.ts`, the Settings client
  (`web/src/pages/settings/api.ts`) and Debug's direct `/api/version` fetch
  all share `redirectToLogin()` in `api.ts`, which redirects once to
  `/login?next=<current path and hash>`. The old page addresses
  (`/aerie/settings`, `/aerie/mesh`) redirect unauthenticated requests to
  `/login?next=<request path and query>` as well.

## Routing and navigation

The React app uses `HashRouter`, so the route lives in the URL fragment
(`/aerie/#/events`) and the server only ever serves static files.

| Route | Page |
|---|---|
| `/` | Live |
| `/events` | Events |
| `/playback` | Playback |
| `/review` | Review |
| `/detection` | Detection (master switch, sensitivity, people counter, camera groups, detection types, stages, per-camera detection and live activity) |
| `/faces` | Faces (`?person=<id>`; `/faces/<id>` also opens the same person view) |
| `/system` | System (`?view=overview\|cameras\|mesh\|storage\|logs`) |
| `/mesh` | Mesh |
| `/settings` | Settings (`?tab=cameras\|storage\|memory\|features`; deep-link handling lives in the Settings page) |
| `/cameras`, `/memory`, `/features` | Redirect to `/settings?tab=…` (canonical Settings deep link). `/storage` likewise goes to the storage tab URL. |
| `*` | NotFound ("Nothing here.", "Go to Live") |

Every route sets a distinct `document.title` while mounted and restores the
previous title on unmount (StrictMode-safe via `useDocumentTitle`): `Live -
Aerie` (or `<Camera> - Live - Aerie` when a camera is expanded), `Events -
Aerie`, `Playback - Aerie`, `Review - Aerie`, `Detection - Aerie`, `Faces -
Aerie`, `General Stats - Aerie` / `Cameras Stats - Aerie` / `Mesh - Aerie` /
`Storage Stats - Aerie` / `Logs - Aerie` for System's views, `Mesh - Aerie`,
`Settings - Aerie` and `Page not found - Aerie`. The Faces rail item stays
active on `/faces?person=<id>` and `/faces/<id>`.

Pages that keep view state in the URL query (Events, Review, Playback, System
and Settings) follow the React Router location as the source of truth: a
shell `Link` to the current path (for example re-clicking the active rail
item, or a StatusBar Settings link while already on Settings) resets or
updates the visible view to match the clean URL. A last-applied-hash guard
deduplicates the browser's `hashchange` event that follows the router update,
so deep-linked events and in-flight fetches are not reset twice; without a
router (unit tests) the same pages fall back to `hashchange`/`popstate`.

A UI served from `nvr.ui_dir` loads `menu.js`, whose status bar links to
`/settings#storage` and `/settings#memory`. It shows Aerie's settings in a frame;
inside a frame the app leaves out its rail, header and status bar.

Routes outside the app's own files:

| Server route | Behavior |
|---|---|
| `GET /aerie/settings` | `302` → `/aerie/#/settings`, keeping the query (without a session when `api.token` is set, first `/login?next=%2Faerie%2Fsettings`). |
| `GET /aerie/mesh` | `302` → `/aerie/#/mesh` (same sign-in rule). |
| `GET /aerie/storage` | `302` → `/aerie/#/settings?tab=storage` (the React Settings storage tab). |
| `GET /aerie/menu.js`, `/aerie/logo.svg` | Static assets, `Cache-Control: no-cache`. |
| `GET /aerie/` | Built React app (`web/dist`), `no-store` + `X-Frame-Options: SAMEORIGIN`; assets immutable. |
| `GET /login`, `POST /api/login`, `GET /api/logout` | Sign-in shell (see above). |

## Pages

- **Live** polls `GET /api/cameras` every 10 s and `GET /api/aerie/overview`
  every 4 s (both pause in hidden tabs) and lays the cameras out in cards.
  With auto-live on (persisted `aerie-live-auto`, default on) an idle camera
  shows a cache-busted `latest.jpg` still and only opens its stream while
  `overview.motion` is true plus a 15 s grace; tiles off screen or in hidden
  tabs also fall back to stills. A camera that is `running_here` gets an
  `MsePlayer`: the server sends fragmented MP4 over
  `/live/mse/api/ws?src=<camera>` and the browser plays it with Media Source
  Extensions (codecs negotiated with `isTypeSupported`, `ManagedMediaSource`
  preferred). Audio controls appear only when
  `GET /api/go2rtc/streams/<camera>` advertises an audio track; Aerie's
  streams are video only. Cameras that are disabled, elsewhere, unassigned
  or only assigned to another node show honest placeholders: the status line
  counts every `tileState` category (live, connecting, error, elsewhere,
  disabled, unassigned), the filters are All / Here / Not here, and a camera
  with only a pool or overview owner is labelled "Assigned to <node>" rather
  than claimed active or recorded there. Only an `overview.active` recorder
  is shown as "Recorded by"/"active on", and only cameras recording on this
  node can take a snapshot. A failed still retries on each refresh tick (and
  immediately when the tile becomes visible again). Clicking a tile opens
  `#/?camera=<name>` (deep-linkable, with document title and Back/Forward),
  right-click or `⋯` opens the context menu (stream stats, reload, snapshot,
  expand), and the expanded dialog adds fullscreen/fullscreen lock, PiP,
  zoom/pan and a link to the camera's Events. Menus and tooltips portal into
  the fullscreen wall, expanding a camera leaves page fullscreen so the dialog
  is painted, and the expanded stream pauses while the tab is hidden. An
  unknown `?camera=` name shows a "Camera not found" notice and keeps the
  wall shortcuts working. The empty pool links to the SPA Settings cameras
  tab.
  Below 992 px, where the rail becomes a drawer, controls are 40-44 px high and
  a tile's actions are a row under the picture; Reload and Expand move to the
  tile's menu, and tiles 260 px or narrower keep only movement, speech, talk
  and the menu. The expanded view shows its buttons four to a row on phones.
- **Events** lists events from `GET /api/events` with server-side filtering
  (camera or camera group, label, zone, sub-label, min/max score, clip and
  snapshot flags, time range), sorting and paging (`offset`/`limit` with
  `X-Total-Count`), so every retained event is reachable. Filters, sort, page,
  view (`table`/`grid`/`summary`), column count and the open event live in the
  hash and the view preference is kept in `localStorage`. A **Face** filter
  loads the face library from `GET /api/aerie/faces`, sends `face=<person_id>`
  to `/api/events` (the timeline uses the same filter), shows a removable
  "Face: <name>" chip and clears with the other filters; when the face library
  fails the control is hidden (an active `face=` deep link still shows a chip
  to clear). Thumbnails are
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
- **Playback** watches one camera's day: camera and day pickers (future
  dates disabled; recording and event markers), hour strip with real DST hour
  cells, the shared seekable timeline, a recordings list (motion/objects
  filter, sorting, pagination) and an HLS player. The player uses MSE with a
  seek-aware fragment loader (native HLS only when Media Source is missing),
  defers seeks while scrubbing, shows buffering after 3 s, downloads a clip as
  MP4, remembers speed (0.5-16×, or 0.5-2× on Safari) and mute, and supports
  real browser fullscreen with an overlay fallback. Keyboard shortcuts: Space
  or K play/pause, ←/→ ±10 s, ↑/↓ ±1 s, M mute, F fullscreen, Escape closes
  fullscreen. Camera, day, range and filter live in the hash query
  (`#/playback?camera=…&day=…&from=…&to=…&filter=…`) so links, reloads and
  Back/Forward restore the view. `ui.time_format` and `ui.timezone` from
  `/api/config` control displayed times and summary buckets. Preferences use
  `localStorage["aerie-playback-rate"]` and `localStorage["aerie-playback-muted"]`;
  until a rate is chosen in the player, the Settings UI preference
  `playbackRate` (Default Playback Rate) applies.
  Timeline events are fetched up to the node's 500-event retention cap.
  Preview thumbnails/clips are not generated by the backend yet, so scrubbing
  shows the target wall time instead of preview frames.
- **Review** opens on a rolling **Last 24 Hours** window (a day can be picked
  from the calendar, with a reset back to the rolling window). It loads all
  events up to the node's 500 event limit, polls events and motion every 30 s
  while visible, and shows **New Items To Review** when new event ids arrive;
  rolling refreshes keep the user's timeline zoom, playhead and interaction
  state, and only a real range change resets them. Filters (cameras, labels,
  zones, search, camera groups) come from `/api/config`, `/api/cameras`,
  `/api/labels` and observed events; zones match either entered or current
  zones client-side. The shared timeline shows epoch-aligned motion bins and
  event spans with zoom, minimap, selection and a draggable handlebar; its
  ticks sit on real wall-clock boundaries and its labels, status row, tooltips,
  pills and ARIA follow `ui.timezone` and `ui.time_format` (other pages that
  pass no clock keep the 24-hour browser default). Keyboard navigation starts
  inside the visible window after zooming and pans to keep the cursor visible.
  The header has buttons for today, yesterday and the five days before, with a
  dot on those that have recordings, beside the calendar.
  Cards show a loading thumbnail, clip affordance, a hover preview (a right
  swipe on touch) and multi-select for bulk delete. The preview starts after
  200 ms and loops at most 8 s of video from just before the event, muted and
  at twice the speed, over the thumbnail once it plays. Export and Mark
  reviewed are disabled with an honest note because the node answers 501 for
  those endpoints. **Motion** mode shows per-camera preview tiles from
  `/api/preview` ("No Preview Found" when no recording covers the segment),
  playback controls (play/pause, 4-16× speed, next/previous motion, seek,
  motion-only) and opens Playback URLs. The event drawer probes the clip
  endpoint instead of trusting `has_clip`, and offers downloads, Open in
  playback, Copy link, Prev/Next (arrow keys; Esc closes and focus returns to
  the card; an open delete confirmation is bound to its event and blocks
  navigation until closed) and fetches deep-linked events even when the events
  list request fails. Rolling-window hour groups carry Today/Yesterday/date
  labels so the same clock hour on two days stays distinct. Filtering, range,
  mode and the open event live in the `#/review?...` hash for sharing and
  refresh. Settings from `/api/config` (`ui.timezone`, `ui.time_format`, camera
  zones and groups) drive day bounds, the configured-timezone Today/Next
  day/calendar (including recorded-day dots), clock format and options.
  Alerts/Detections severity counts, reviewed state and exports remain
  API-limited (see `docs/FEATURES.md`).
- **System** shows the node's own status from `/api/health` and
  `/api/aerie/stats` plus the node overview from
  `/api/aerie/overview`: identity/health/version/uptime tags, a Live switch
  (5 s serial polling, next poll only after the previous settles; paused =
  once), Refresh now with a loading spinner and "Last refreshed" timestamp,
  memory/upload/archive/buffer cards, resource history sparklines (memory, CPU,
  upload, camera FPS, network, disk I/O, buffer, pending upload) with
  hover/focus readouts (dots are visual overlays and never steal the pointer)
  and 5 min min/max summaries, and the Cameras, Mesh, Storage and Activity &
  logs panels. The section nav sticks flush under the opaque shell header and
  covers the full pane width; section jumps land 14 px below it, deep links,
  reloads and Back/Forward wait for status, overview and details to settle
  before scrolling, and on phones the active tab is scrolled into view with
  fade cues when more tabs sit off-screen. Card bodies and trend summaries stay
  inside their cards at every width. The Upload card warns only while the
  overview reports a current storage error; cumulative `upload.failures` and
  the last error stay as history/counts and do not raise an alarm after
  recovery. Cameras show the active recorder (`active || owner`),
  Off/Moving/Recording/Not connected state, per-camera queue failures and
  `queue.last_error` without expanding, and expanded detail with buffer, queue,
  archive and per-camera FPS history from `/api/stats/history`. Storage computes
  each camera's share of the quota total and adds Other (quota used outside
  recordings) and Unused rows; recording days are requested in the browser's
  local timezone. When the platform does not measure machine CPU or network
  counters (`-1`), the CPU and Network tiles fall back to Aerie's own CPU and
  this node's local camera and upload traffic and say so; pool-wide camera
  rates from other mesh members are not attributed to this node. Missing
  overview counters read "overview unavailable" rather than a platform limit,
  and Camera FPS explains when no camera streams locally. Optional extended
  stats endpoints are probed and each has its own 6 s timeout and settlement,
  so one hung endpoint cannot block version, history, days, storage or logs;
  on a standalone node without `nvr.config` the page shows one honest
  "Not available - extended stats API is off" notice instead of raw 404s.
- **Mesh** shows the mesh overview from `/api/aerie/overview` every 2s:
  summary, wire map, node cards and links/cameras/queues/uploads tables.
- **Detection** (`/detection`) is the detection control center. It reads
  `GET /api/aerie/settings` and `GET /api/labels` and polls
  `GET /api/events?limit=24` (total from `X-Total-Count`),
  `GET /api/events/summary?timezone=…` and best-effort
  `GET /api/aerie/overview` every 5 s serially while the tab is visible.
  Summary tiles, a five-stage pipeline flow (camera frames → motion →
  detection types → tracking → events), label mix and a recent detections
  feed with thumbnails show honest loading, empty and error/retry states.
  Edits are a draft until Save changes: the master "Enable detection" switch
  (off shows a callout and disables child controls while preserving their
  values), a **Sensitivity** section with High sensitivity / Balanced / Low
  sensitivity presets (plus a "Custom" chip when edited) and four slider +
  number controls for Motion threshold, Minimum motion area, Minimum
  detection size (% of picture, stored as a 0-1 share) and Minimum detection
  area. A "People counting & faces" subgroup inside Sensitivity adds three
  slider + number controls: Minimum face size (px, 8-200, default 24),
  Person match threshold (%, 50-95, default 70, stored as the 0-1
  `people_min_similarity`) and Count window (seconds, 5-300, default 30); they
  are independent of the motion presets (presets keep the chosen people
  values). The page also has built-in "Motion detection" plus one card per
  `/api/labels` label, the three stages ("Analyse video for motion", "Follow
  what moves", "Keep events") with contextual warnings, and per-camera
  switches from `settings.cameras` (with honest recent event counts and
  thumbnails). A **People counter** section holds the master "Count people"
  toggle (off by default, help text states recording and detection are
  unaffected); when on, the page polls `GET /api/aerie/people` every 5 s while
  visible and shows live person counts per camera with person names/unknown
  chips and thumbnails, plus combined counts on group cards; when off it shows
  a muted disabled note and makes no people request. Honest loading, "not
  saved yet"/"not active on the node" notices, and errors with Try again are
  shown. A **Camera groups** section manages `groups` (group name → camera
  names): cards show pretty camera chips, combined live counts and
  Rename/Remove controls, an inline "Add group" form validates a non-empty
  unique name and at least one camera, and the empty state explains grouping
  cameras in the same room. Reset restores saved values; `beforeunload` warns
  when dirty; `persistent === false` shows the restart notice. Save sends
  `PUT /api/aerie/settings/extras` with `{enabled, motion, detection, events,
  people, types, cameras, groups, sensitivity}` (every displayed type and
  camera key with a boolean, the group map, and
  `sensitivity: {motion_threshold, motion_contour_area, detection_min_share,
  detection_min_area, face_min_size, people_min_similarity,
  people_window_seconds}`) and reloads settings; type-only and detection box
  threshold changes do not reconnect cameras, while master, motion,
  per-camera and motion sensitivity (threshold/contour area) changes do.
  `document.title` is "Detection - Aerie" while mounted.
- **Faces** (`/faces`) is the face library and search view. The library loads
  `GET /api/aerie/faces` and shows a hero with stats (known people, unknown
  clusters, faces indexed, events indexed), a name/camera search, Refresh and
  Add person actions, and a card per person (thumbnail with icon fallback,
  name or "Unknown", Known/Unknown badge, face/event counts, last seen
  relative time and date, camera chips, Rename and Delete via Popconfirm),
  with loading skeleton, empty, filter-empty and error/retry states. Add
  person posts `{name, image?}` to `POST /api/aerie/faces` (JPEG/PNG up to
  8 MB read with `FileReader` into a data URL, preview and remove); Rename
  sends `PUT /api/aerie/faces/{id}` `{name}`; Delete sends
  `DELETE /api/aerie/faces/{id}`, each with loading, success and error
  feedback. Opening a card navigates to `/faces?person=<id>` (or
  `/faces/<id>`), so reloads, Back/Forward and shares restore the person.
  The person view loads `GET /api/aerie/faces/{id}` and shows the person
  header (back button, thumbnail, name or "Unknown", badge, stats, cameras),
  **Live streams** on top (`detail.live` cameras rendered with `MsePlayer`,
  "Live now" badge, pretty camera name, link to `/?camera=<camera>`, and an
  honest thumbnail fallback when live video cannot play; otherwise "Not
  currently seen on any camera"), then **Recordings** newest first with a
  thumbnail, camera, start/end/duration, face match score, label, Play clip
  in a modal (seekable `vod_url` HLS through `useHlsPlayer` falling back to
  `clip_url` MP4 with a note), Download clip (`clip_url` + `download`),
  Snapshot, Open in Playback (`#/playback?camera=&day=&at=`) and Open event
  (`#/events?event=`), plus "No recordings of this person yet" and error/retry
  states. Display times follow `/api/config` ui preferences. `document.title`
  is "Faces - Aerie" while mounted.
- **Settings** has Cameras, Storage, Memory and Features tabs talking to the
  node's JSON API plus client UI preferences and read-only views of the node
  configuration; the full view list is in the Settings section below. The
  static `/aerie/settings` page stays served unchanged for embedded links.
- **NotFound** is the styled 404 inside the shell for unknown hash routes.

### Lag

Live tiles show `lag <n> s` beside the frame rate, and the expanded view a
Lag figure: how far the picture on screen is behind the newest video the
browser has received. It is shown only while the stream is live. The delay
inside the camera and on the way to the node is not part of it.

## Scope: faces, explore and export

Aerie implements a Go face library in the node backend and the React **Faces**
screen (`/faces`) described above: `GET /api/aerie/faces`, `GET
/api/aerie/faces/{id}`, thumbnails, enroll/rename/delete (`POST`/`PUT`/`DELETE
/api/aerie/faces`), the live `/api/aerie/people` counter, camera groups and
face/people sensitivity saved in `PUT /api/aerie/settings/extras`. The Events
page can filter by a library person with `GET /api/events?face=<person_id>`
and events may carry a `faces` array.

Explore (`/explore`) and Export (`/export`) remain out of Aerie's React IA
(Live, Events, Playback, Review, Detection, Faces, System, Mesh, Settings) and
are documented in `docs/FEATURES.md`; no dead Explore or Export screen is added.
If they are implemented later they should arrive with their real backend
endpoints and screens.

## Theming

Theme is `light`, `dark` or `system`, with a teal (default), blue, violet, rose
or orange accent picked from the same menu. The accent is stored as
`colorScheme` beside the mode, set as `data-accent` on `<html>`, and its shades
live in `src/accents.css` (`ACCENTS` in `theme.tsx` holds the ones antd needs).
`main.tsx` / `ThemeProvider` read
`localStorage["aerie-ui-theme"]`, then `prefers-color-scheme` in `system` mode.
Both plain modes (`"dark"`) and a JSON theme value such as
`{"theme":"dark","colorScheme":"blue"}` are accepted; storage access is
guarded so private mode/sandboxed frames do not throw. With the teal accent the
chosen mode is written as a plain string to `aerie-ui-theme` (otherwise as
`{theme, colorScheme}`), which the sign-in page, part of the
app, reads too. An inline script
in `web/index.html` sets `data-theme` and `color-scheme` before the bundle
loads to avoid a light flash, and `theme-color` metas exist for light/dark. In
`system` mode the app listens for `prefers-color-scheme` changes.

The default palette is **slate surfaces with Aerie teal** (the hex values below
are teal's; the other accents use the same shades of their hue) (`theme.tsx` `colorPrimary`
and shell CSS variables). Filled interactive controls use the
contrast-corrected teal `#0f766e` (5.47:1 with white text; dark active fills
`#115e59`, 7.58:1) for the active rail/drawer link, skip link, Settings active
tab, primary buttons, checked switches and the `Go to Live` empty-state link,
so every filled control clears WCAG AA. The teal `#14b8a6` remains the
decorative accent (timeline, charts, hero lines). Focus rings are `#0f766e` on
light surfaces and `#2dd4bf` on dark ones (≥3:1 non-text contrast).

Semantic tokens are contrast-corrected in both themes: light `colorInfo
#0369a1`, `colorSuccess #15803d`, `colorWarning #b45309`, `colorError
#b91c1c`; dark `#7dd3fc`, `#4ade80`, `#fbbf24`, `#f87171`. Secondary copy,
descriptions, hints and placeholders use explicit AA-safe shades
(`colorTextSecondary`/`colorTextDescription` `#475569` light and `#cbd5e1`
dark; `colorTextTertiary` `#526075` light / `#94a3b8` dark;
`colorTextPlaceholder` `#5b6b80` light / `#94a3b8` dark), and global CSS
overrides give Ant Design's filled status and preset tags (`default`, `blue`,
`geekblue`, `gold`, `orange`, `green`, `purple`, `success`, `processing`,
`warning`, `error`) ≥4.5:1 text/background pairs in both themes. The status
bar keeps the live red state, darkened for light surfaces (`#b91c1c`; dark
keeps `#eb6263`). The primary fill token is `#0f766e` with `#14b8a6` as the
decorative accent.

## Settings

`web/src/pages/Settings.tsx` is a single page with a wrapping tab strip.
`web/src/pages/settings/useSettingsTab.ts` keeps the active view in the URL:
inside the app the React Router location is the source of truth (so `<Link>`
pushState navigation from the StatusBar, rail or Live updates the visible
view, not only hashchange/popstate), with an equivalent hash-listening
adapter used without a router in unit tests. Switching views replaces the
URL; external navigation into Settings while an editable draft is dirty
reverts the URL to the visible view, keeps the draft mounted and opens the
unsaved-changes confirmation before leaving.

| View | URL | Content |
|---|---|---|
| Cameras | `?tab=cameras` | rename cameras, add a camera manually by URL, network discovery (`/api/aerie/discovery`) |
| Storage (default) | no query, or `?tab=storage` | backend, file size and retention |
| Memory | `?tab=memory` | memory budget, recording length, per-camera memory |
| Features | `?tab=features` | TogetherSummary and a read-only "Detection has its own page" card linking to `/detection` (no detection switches) |
| UI | `?page=ui` | client-only browser preferences |
| Enrichments | `?page=enrichments` | read-only values from `GET /api/config` |
| Camera settings | `?page=camera-settings&camera=<name>` | read-only camera values from `GET /api/config` |
| Masks & zones | `?page=masks-zones&camera=<name>` | read-only zones and masks from `GET /api/config` |
| Motion tuner | `?page=motion-tuner&camera=<name>` | read-only motion values from `GET /api/config` |
| Debug | `?page=debug&camera=<name>` | version, health, labels, detectors and camera values |
| Users | `?page=users` | read-only `GET /api/users` and `GET /api/profile` |
| Notifications | `?page=notifications` | read-only notification config |
| Plus | `?page=plus` | read-only service state and snapshot configuration |

The section-fragment bookmarks still work: `/aerie/#cameras`, `/aerie/#storage`,
`/aerie/#memory` and `/aerie/#features` redirect to the canonical Settings
deep link (`#/settings?tab=memory`, etc.), and the trailing-fragment form
`#/settings#features` is normalised to `#/settings?tab=features` on mount.
A default `storage` view omits `tab` from the hash when the page writes it;
the `/aerie/storage` server redirect keeps `?tab=storage`. Every
other view appears in the URL so reload and deep links keep the view. The
four camera-scoped pages keep `?camera=<name>` and share a camera selector:
once `GET /api/config` has loaded, a missing `?camera=` is filled with the
effective first camera and an unknown name is replaced with that camera while
an inline notice explains the fallback, so the URL and the camera on screen
always agree.

The tab strip uses roving `tabIndex` (0 on the active tab, -1 on the others),
`aria-controls` only on the active tab pointing at the rendered
`settings-panel-<view>`, and ArrowLeft/ArrowRight/Home/End move focus and
selection between the 13 sections.

### Aerie tabs

- **Cameras**: lists the pool cameras with inline Rename, an Add camera
  manually form (name, stream URL, optional copy-settings template), network
  discovery and found/added camera lists. Renaming calls
  `PUT /api/aerie/cameras/{name}` and moves camera switches, groups and
  discovery records; manual adds call `POST /api/aerie/cameras` and persist
  with the settings file.
- **Storage**: usage, backend select/fields, Test and save with switch
  confirmation, File size and Retention. `TogetherSummary` ("What these
  settings add up to") sits at the top of Storage, Memory and Features
  (hidden on Cameras) and renders live from the shared file-size and
  recording drafts in `settings/drafts.tsx`. Summary and usage copy is
  pluralised ("1 camera sends…", "1 recording").
- **Features** is read-only: it keeps `TogetherSummary` and shows a compact
  "Detection has its own page" card with the saved Detection on/off, Motion,
  Follow what moves, Keep events, enabled type count and camera count plus an
  "Open Detection page" link to `/detection`. Detection switches live on the
  Detection page; nothing is saved from this tab.
- **Drafts survive sibling saves**: each card's reset effect compares the
  saved slice values (files, recording, storage kinds/disks, memory, cameras,
  extras, retention settings) with the last applied snapshot rather than
  object identity, so reloading fresh objects after saving one card only
  resets the saved fields and keeps other cards' unsaved drafts (and the
  dirty guard) intact.
- **Retention is independent of the settings read**: when
  `GET /api/aerie/settings` fails, Storage still renders the retention card
  from `GET /api/aerie/retention`. 501 shows unsupported-storage guidance;
  503 (archive still listing) shows its message with Try again and retries
  every 3 s; other statuses show only the server message. `cameras` is
  always a JSON array from the API (`pool.CameraNames()` on a standalone node
  without `nvr.config`, never `null`), and the card defensively treats a
  missing/null list as empty ("No cameras are configured.").
- **Camera-rate refresh**: while `settings.system.rate <= 0`, the page calls
  `refreshSystem()` every 4 s, merging only `system` and staying silent on
  errors. System-only merges keep typed drafts; a full reload resets only
  cards whose saved values actually changed.
- **Forms**: every editable card is a native `<form>`; Enter submits it,
  primary buttons use `htmlType="submit"`, and validation/loading states are
  unchanged. Number fields pass `inputmode="numeric"` to AntD InputNumber.
  Backend missing-field validation focuses the missing input and clears
  `aria-invalid`/error status when edited.
- **Per-camera limits**: Keep accepts 1-604800 seconds and Limit (MB) is
  empty or a whole number of at least `max(1, 2 × smallest file)`, matching
  the backend rule and the card copy (which shows the current bound).
- **Unsaved changes**: editable forms register dirty state through
  `settings/unsaved.tsx`; switching to another view (tab buttons, keyboard
  arrows, or in-app router navigation from the StatusBar/rail) asks before
  discarding the changes.

### UI preferences (`?page=ui`)

Stored only in this browser's `localStorage` with these key names and JSON
values (defaults shown):

| Key | Default | Control |
|---|---|---|
| `autoLiveView` | `true` | Automatic Live View switch |
| `alertVideos` | `true` | Play Alert Videos switch |
| `playbackRate` | `1` (options 0.5, 1, 2, 4, 8, 16) | Default Playback Rate |
| `weekStartsOn` | `0` (Sunday; 1 = Monday) | First Weekday |

`Default Playback Rate` is applied by `PlaybackPlayer`; the Settings control
offers only the rates the current browser supports (`playbackRates()`:
0.5, 1, 2, 4, 8, 16 outside Safari; 0.5, 1, 2 on Safari), showing a stored
unsupported value as the clamped rate (for example 8× as 2× on Safari). In
Playback, a valid saved player rate (`aerie-playback-rate`) still wins; an
absent or unsupported stored rate falls through to the Settings default,
clamped to the browser's supported rates, so Playback always starts with a
selected speed the browser can actually play. The Live and Review views do
not yet use automatic live switching, alert videos or the calendar week
start; those preferences are persisted for when they do. **Clear All
Layouts** removes `*-draggable-layout` keys (and best-effort matching keys
from the shared browser IndexedDB store); **Clear All Streaming Settings**
removes `streaming-settings` the same way.

### Read-only / API-limited views

The remaining settings surfaces are read-only: they render what existing
Aerie APIs return and state "Aerie backend does not support editing this
yet". No view shows a save control for an unsupported mutation.

| View | Data read | Not supported yet |
|---|---|---|
| Enrichments | `GET /api/config` (`semantic_search`, `classification.bird`, `face_recognition`, `lpr`, `genai`) | enrichment models and config writes; `PUT /api/config` is 501 |
| Camera settings | `GET /api/config` (`cameras[...]` streams, detection, review, recording, snapshots, audio) | editing camera config |
| Masks & zones | `GET /api/config` (`zones`, `motion.mask`, `objects.mask`) | polygon editor and saving masks/zones |
| Motion tuner | `GET /api/config` (`cameras[...] .motion`) | tuning motion values from the UI |
| Debug | `GET /api/version`, `/api/health`, `/api/labels`, `/api/config` | live tracked objects/object detection |
| Users | `GET /api/users`, `GET /api/profile` | adding/removing users or changing passwords; one admin whose password is `api.token` |
| Notifications | `GET /api/config` (`notifications`) | web push registration, test notifications, notification settings |
| Plus | `GET /api/config` (`plus`, `model`, camera snapshots) | Plus service connection, API key validation or model selection |

Read-only views load `GET /api/config` only while active, share the loaded
configuration across them, and show an error with Try again if it fails.
Once configuration has loaded, a failed reload keeps the last values visible
but shows the error alert on the active view (and in Debug after Reload)
marked as stale; Try again clears it on success. On a standalone node without
`nvr.config`, `/api/version`, `/api/users`, `/api/profile` and `/api/labels`
are served by `EnableAerie` (so Users and Debug still show real values) while
`/api/config` answers 404 with a JSON `nvr.config` explanation; the
config-backed views show that honest notice without a Try again button or a
raw "Not Found"/"404 page not found". All other JSON writes still need
`api.token` on the server (403 otherwise).

## Endpoints used

| Area | Endpoint |
|---|---|
| Shell / StatusBar | `GET /api/aerie/overview` (2s serial, visible only), `GET /api/health` |
| Auth | `POST /api/login` (JSON `{user, password}`), `GET /api/logout` → 303 `/login` |
| Live | `GET /api/cameras` (10s), `GET /api/aerie/overview` (4s while cameras exist), websocket `/live/mse/api/ws?src=<camera>` |
| Live | `GET /api/go2rtc/streams/<camera>` (audio capability, cached), `GET /api/cameras/<camera>/latest.jpg` (stills/snapshots) |
| Events | `GET /api/events` (`cameras`/`groups`/`labels`/`zones`/`sub_labels`/`face`, `after`, `before`, `min_score`, `max_score`, `has_clip`, `has_snapshot`, `sort`, `offset`, `limit`; `X-Total-Count`) |
| Events | `GET /api/events/{id}`, `/thumbnail.jpg`, `/snapshot.jpg`, `/clip.mp4`, `DELETE /api/events/{id}` |
| Events | `GET /api/events/summary`, `/api/recordings/summary`, `/api/cameras`, `/api/labels`, `/api/sub_labels`, `/api/aerie/faces`, `/api/config` |
| Events | `GET /vod/{camera}/start/{from}/end/{to}/index.m3u8` (plus `/media/...` segments) |
| Events | websocket `/ws` (`events` topic) |
| Faces | `GET /api/aerie/faces`, `GET /api/aerie/faces/{id}`, `GET /api/aerie/faces/{id}/thumbnail.jpg`, `POST /api/aerie/faces` (`{name, image?}`), `PUT /api/aerie/faces/{id}` (`{name}`), `DELETE /api/aerie/faces/{id}`, `GET /api/config` |
| Playback | `GET /api/cameras`, `GET /api/config` |
| Playback | `GET /api/{camera}/recordings`, `GET /api/{camera}/recordings/summary?timezone=…` |
| Playback | `GET /api/recordings/summary`, `GET /api/events?…&limit=500`, `GET /api/events/summary`, `GET /api/review/activity/motion` |
| Playback | `GET /vod/{camera}/start/{from}/end/{to}/master.m3u8` and its init/media segments (MSE) |
| Playback | `GET /api/{camera}/recordings/{time}/snapshot.jpg`, `GET /api/{camera}/start/{from}/end/{to}/clip.mp4` |
| Review | `GET /api/events?limit=500&after=&before=` (cameras/labels filters), `GET /api/events/{id}`, `DELETE /api/events/{id}` |
| Review | `GET /api/review/activity/motion?scale=300` and `scale=15`, `GET /api/recordings/summary?timezone=`, `GET /api/config`, `GET /api/cameras`, `GET /api/labels` |
| Review | `GET /api/preview/{camera}/start/{start}/end/{end}`, `GET /api/events/{id}/clip.mp4`, `snapshot.jpg`, `thumbnail.jpg` |
| System | `GET /api/aerie/stats` (5s), `GET /api/health`, `GET /api/aerie/overview` (5s), `GET /api/version`, `GET /api/stats`, `GET /api/stats/history`, `GET /api/recordings/summary`, `GET /api/recordings/storage`, `GET /api/logs/aerie` |
| Mesh | `GET /api/aerie/overview` (2s) |
| Detection | `GET /api/aerie/settings`, `GET /api/labels`, `GET /api/events?limit=24` (`X-Total-Count`), `GET /api/events/summary?timezone=…`, `GET /api/aerie/overview` (5s serial, best effort), `GET /api/aerie/people` (5s serial while Count people is on and visible), `PUT /api/aerie/settings/extras` (`{enabled, motion, detection, events, people, types, cameras, groups, sensitivity}` with `face_min_size`, `people_min_similarity`, `people_window_seconds`) |
| Cameras settings | `GET /api/aerie/discovery`, `POST /api/aerie/discovery`, `POST /api/aerie/cameras` (`{name, url, like}`), `PUT /api/aerie/cameras/{name}` (`{name}`) |
| Settings | `GET/PUT /api/aerie/settings`, `GET/PUT /api/aerie/retention`, `POST /api/aerie/retention/preview`, `GET/POST /api/aerie/discovery`, `PUT /api/aerie/settings/storage`, `/memory`, `/recording`, `/files`, `/extras` (`enabled`/`motion`/`detection`/`events` plus optional `types`/`cameras` maps and `sensitivity` block; `GET` extras returns both maps as objects and effective `sensitivity` values), `/cameras` |
| Settings read-only views | `GET /api/config`, `/api/labels`, `/api/users`, `/api/profile`, `/api/health`, `/api/version` |

All JSON requests go through `api()` in `api.ts` except the Settings client
(`src/pages/settings/api.ts`), which keeps HTTP status codes in `ApiError`.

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
- Without `nvr.config`, `EnableAerie` still serves `/api/version`, `/api/users`,
  `/api/profile`, `/api/labels` and `/api/health`, plus Aerie's own status
  shape at `/api/stats`. `/api/config` answers 404 JSON explaining that the
  node has no `nvr.config`; the other extended routes (`/api/stats/history`,
  `/api/recordings/summary`, `/api/recordings/storage`, `/api/logs/aerie`)
  are not registered. The page detects this and shows unified unavailable
  states rather than treating the status shape as extended stats.
- On non-Linux platforms `net_in`, `net_out`, `disk_read` and `disk_write` are
  `-1` (unknown). Network falls back to this node's own camera rates in
  (`load.cameras`) and upload rate out, labelled "Aerie traffic (camera +
  upload rates)"; pool-wide camera rates from other mesh members are excluded
  and overview camera rates are used only when the self load snapshot is
  absent. Whole-machine disk I/O remains "not measured on this platform"; if
  the overview itself is unavailable the CPU, Network, Disk I/O and Upload rate
  tiles say "overview unavailable" instead.
- System details requests abort individually after 6 s and publish as they
  settle; a hung optional endpoint (for example `/api/logs/aerie`) shows its
  own timeout error while the other details remain visible.

## Screenshots

Full-page UI captures live in `docs/screenshots/` (`<screen>-*.png`,
including `shell-*.png` and per-gap `shell-gap-SHELL-*.png`).
They are captured with Playwright/Chromium against a local devlab instance
(`cmd/aerie-devlab` + `bin/aerie` with the lab config) at 1440×900 desktop,
1024×768, 768×1024 and 390×844 mobile, in light and dark themes. The status
bar is fixed at the bottom, so it is visible in viewport captures; the shell
does not use a `position: static` override for shell captures. The
`system-*.png` captures and the Round 3 System gap evidence
(`system-gap-SYSTEM-R3-*.png`) use the current shell and status bar on
the same viewports/themes; fixture mocks are used where a live lab cannot
produce the state.

Round 3 Shell audit evidence lives in
`shell-gap-SHELL-R3-{1..10}-*.png`. The stale pre-Round-2 captures for
Events, Playback, Mesh, Settings and the Events/Playback timeline base
screenshots (previously showing the old labelled sidebar, no status bar and
the faded light wordmark) were refreshed against the current build with the
52px rail/drawer, header theme/sign-out controls, bottom status bar and
contrast-corrected colours; page-specific Round 3 gap evidence screenshots
were left untouched. `live-*`, `review-*`,
`timeline-review-*`, `timeline-theme-*`, `system-*`,
`detection-*` and `settings-features-moved.png` were already
current-shell captures.

The Live camera actions menu and the Cameras settings manual-add and rename
controls are captured in `live-camera-actions-menu.png` and
`settings-cameras-rename-add.png` at 1440px desktop.

The Faces and Detection people/group additions are captured in
`faces-library.png`, `faces-search-live-recordings.png`,
`faces-dark.png`, `faces-mobile.png` (390×844),
`detection-people-groups.png` and
`detection-sensitivity-people.png` at 1440×900 (mobile 390×844) with the
current 52px rail/header/status bar shell, using deterministic API mocks.
