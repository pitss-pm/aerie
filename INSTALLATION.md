# Installation and deployment

Aerie is a cloud-first, self-hosted NVR distributed as a single Go binary with
the TypeScript web UI embedded in it. A node records cameras into a RAM ring
buffer and uploads video to cloud or network storage; several nodes can form a
leaderless mesh and share the camera pool. Face detection, the face library,
people tracking/counting and camera groups are built in.

This guide covers building from source, running locally, Docker, a
homeserver deployment, upgrading, tests and troubleshooting. For how the
pieces fit together, see [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md).

## Requirements

| Component | Needed for | Notes |
|---|---|---|
| Go 1.26+ | building the binary | `go.mod` pins the toolchain |
| Node.js 22+ and npm | building the web UI | only for `make web` / `npm run build`; the UI is embedded into the binary |
| ffmpeg | motion analysis, object tracking/events, ffmpeg-backed cameras, stills | the runtime image already includes it; without ffmpeg a node records RTSP natively but does not run motion analysis |
| Docker 24+ / Compose v2 | container deployment | optional |
| Android SDK + NDK | Android app library | optional, see [Android](#android) |

Ports: `5080/tcp` for the HTTP API and web UI, `7946/udp` for mesh
heartbeats and gossip (multicast `239.255.77.77:7946` and/or static peers).
Outbound HTTPS is needed for cloud storage, and the camera network must be
reachable (RTSP/HTTP).

`web/dist` is generated output and is not committed. Only the empty
placeholder `web/dist/.gitkeep` is tracked. Build the UI before building the
binary without the Makefile; an unbuilt checkout still compiles and serves a
`503` placeholder under `/aerie/` explaining how to build it.

## Build from source

```bash
git clone https://github.com/pitss-pm/aerie.git
cd aerie
make build
```

`make build` runs `make web` first (installs `web/node_modules` with
`npm ci` if missing, then `npm run build`) and then builds:

- `bin/aerie` - the node binary, with `web/dist` embedded
- `bin/aerie-devlab` - a local development bench (synthetic RTSP cameras and
  an in-memory S3 endpoint)

Other useful targets:

```bash
make web          # build only the UI into web/dist
make test-short   # Go unit tests
make test         # all Go tests, including end-to-end (needs ffmpeg)
make lint         # gofmt -l . && go vet ./...
make docker       # build the container image
```

The web UI can be checked on its own:

```bash
cd web
npx tsc --noEmit
npm test          # Vitest
npm run build     # tsc + vite build
```

## Try it locally (no cameras or cloud account)

```bash
make build
./bin/aerie-devlab        # prints a ready-to-use pool: block and keeps running
```

Copy the printed `pool:` into `my-config.yml` and add the node/API sections
you want (a minimal example):

```yaml
node: { id: lab }
api: { listen: ":5080" }
memory: { min: 64MiB, max: 256MiB }
# plus the pool: block printed by aerie-devlab
```

Run the node in a second terminal:

```bash
AERIE_CONFIG="$(cat my-config.yml)" ./bin/aerie
```

Open <http://localhost:5080/aerie/> for the Aerie web UI. Check the node and
the live stream:

```bash
curl -s localhost:5080/api/health
curl -s localhost:5080/api/stats | jq .memory
ffplay http://localhost:5080/api/cameras/cam0/live.ts
```

## Configuration

Start from [config/config.example.yml](config/config.example.yml):

```bash
mkdir -p config
cp config/config.example.yml config/config.yml
```

A configuration file can come from a path (`-config config.yml`), stdin
(`-config -`), an HTTP(S) URL, or the `AERIE_CONFIG` environment variable.
Values can reference environment variables as `{AERIE_NAME}`.

The main sections are:

| Section | What it controls |
|---|---|
| `node` | node id, placement labels, ffmpeg path, graphics card (`gpu`), shutdown grace, `settings_file`, `disks` |
| `memory` | RAM budget floor/ceiling, share of free memory, reserve, poll interval |
| `mesh` | shared secret, bind address, multicast group, static peers, timeouts |
| `discovery` | automatic camera discovery on the camera network |
| `api` | listen address and API token |
| `pool` | storage backend and the cameras to record |
| `nvr` | optional NVR configuration (`nvr.config`) and an optional static UI directory served at `/` (`nvr.ui_dir`) |

Important settings:

- **`api.listen`** - `:5080` by default. Keep `5080/tcp` reachable only from
  your LAN or reverse proxy.
- **`api.token`** - when set, every API endpoint except `/api/health` needs
  `Authorization: Bearer <token>` (or `?token=` for media players). The web
  UI signs in at `/login` with user `admin` and the token as the password.
  Set the token with an environment variable (`{AERIE_API_TOKEN}`), never in
  a committed file.
- **`mesh.secret`** - at least 16 characters, identical on every node. Keep
  it in an environment variable or an `env` file with mode `0600`.
- **`node.settings_file`** - a writable path (for example
  `/state/settings.yml`) where changes made in Settings, the Detection page
  and camera discovery are saved. Without it, UI changes last until the next
  restart. In Docker, mount a writable volume for it (the rest of the
  container can stay read-only).
- **`node.disks`** - directories the web UI may record to when storage type
  is `disk`.
- **`nvr.config`** - optional NVR configuration file (cameras, zones, labels
  and model defaults). Leave `nvr.ui_dir` unset to serve only Aerie's embedded
  UI at `/aerie/`; when `nvr.ui_dir` is set, that directory is served at `/`
  and Aerie's UI remains at `/aerie/`.
- **`pool.storage`** - `s3` (AWS, R2, B2, MinIO, GCS), `gdrive`, `onedrive`,
  `dropbox`, `webdav`, `azure`, `http` or `discard`. See
  [docs/STORAGE.md](docs/STORAGE.md).

## Web UI paths

| Route | What |
|---|---|
| `/aerie/` | Aerie's own web UI (the binary embeds `web/dist`) |
| `/` | only when `nvr.ui_dir` is set: that directory's static UI; otherwise use `/aerie/` |
| `/login` | sign-in page (when `api.token` is set); `POST /api/login`, `GET /api/logout` |
| `/aerie/settings`, `/aerie/mesh` | lightweight static pages; `/aerie/#/settings` and `/aerie/#/mesh` are the main app screens |

The main UI has eight screens: **Live**, **Events**, **Playback**, **Review**,
**Detection**, **System**, **Mesh** and **Settings**. It is responsive
(phone drawer), supports light/dark/system themes, and keeps the bottom
status bar on every page. See [docs/UI.md](docs/UI.md) for details and
`docs/screenshots/` for captures.

## Docker

The root `Dockerfile` builds the UI in a Node 22 stage, embeds it into a
static Go binary, and produces an Alpine runtime image with ffmpeg,
ca-certificates and tzdata. It runs as UID `65534` and exposes `5080/tcp`
and `7946/udp`.

```bash
docker build -t aerie:latest .
docker run -d --name aerie \
  --restart unless-stopped \
  --network host \
  --read-only \
  --memory 2g \
  --env-file env \
  -v "$PWD/config/config.yml:/config.yml:ro" \
  -v "$PWD/state:/state" \
  aerie:latest -config /config.yml
```

Compose (see [docker-compose.yml](docker-compose.yml)):

```yaml
services:
  aerie:
    image: aerie:latest
    build: .
    restart: unless-stopped
    read_only: true
    network_mode: host          # mesh multicast and cameras on the LAN
    environment:
      AERIE_MESH_SECRET: ${AERIE_MESH_SECRET}
      AERIE_API_TOKEN: ${AERIE_API_TOKEN}
      AERIE_S3_ACCESS_KEY: ${AERIE_S3_ACCESS_KEY}
      AERIE_S3_SECRET_KEY: ${AERIE_S3_SECRET_KEY}
    command: ["-config", "/config.yml"]
    volumes:
      - ./config/config.yml:/config.yml:ro
      - ./state:/state
    mem_limit: 2g               # the memory governor reads the cgroup limit
```

Notes:

- `--network host` is required for mesh multicast discovery on Linux. If you
  must use a bridge network, publish `5080/tcp`, set `mesh.multicast: "off"`
  and list `mesh.peers` as `host:7946`.
- The state directory must be writable by UID `65534` when
  `node.settings_file` is `/state/settings.yml`.
- The memory limit is visible to the governor; keep `memory.max` at or below
  the container limit.
- To decode video on an NVIDIA, AMD or Intel graphics card, build the `gpu`
  target and pass the card to the container: see [docs/GPU.md](docs/GPU.md).

## Homeserver / LAN server example

A common deployment keeps a prebuilt Linux binary, its config and a small
compose file in one directory (for example `/home/<user>/aerie`):

```text
aerie/
  compose.yml
  Dockerfile.local
  env                 # mode 0600, secrets as AERIE_* variables
  config.yml          # node, memory, mesh, api, pool, nvr sections
  state/              # settings.yml written by the UI (owned by UID 65534)
  src/aerie-linux     # cross-compiled binary with the UI embedded
```

Build the binary on a development machine (or on the server):

```bash
cd web && npm ci && npm run build && cd ..
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build \
  -trimpath -ldflags "-s -w -X main.version=$(git rev-parse --short HEAD)" \
  -o aerie-linux ./cmd/aerie
```

Minimal `Dockerfile.local`:

```dockerfile
FROM alpine:3.21
RUN apk add --no-cache ffmpeg ca-certificates tzdata
COPY src/aerie-linux /usr/local/bin/aerie
USER 65534:65534
EXPOSE 5080/tcp 7946/udp
ENTRYPOINT ["/usr/local/bin/aerie"]
```

`compose.yml`:

```yaml
services:
  aerie:
    image: aerie:nvr
    container_name: aerie
    restart: unless-stopped
    network_mode: host
    read_only: true
    mem_limit: 8g
    stop_grace_period: 40s      # time to upload what is still in memory
    env_file: env
    command: ["-config", "/config.yml"]
    volumes:
      - ./config.yml:/config.yml:ro
      - ./state:/state
      # add recording disks if you use storage type disk
```

Deploy or update:

```bash
scp aerie-linux server:/home/<user>/aerie/src/aerie-linux.new
ssh server '
  cd /home/<user>/aerie
  chmod +x src/aerie-linux.new && mv src/aerie-linux.new src/aerie-linux
  src/aerie-linux -version
  docker build -q -f Dockerfile.local -t aerie:nvr .
  docker compose -f compose.yml up -d --force-recreate --no-build
'
curl -s http://server:5080/api/health
```

Open `http://server:5080/aerie/` and sign in with `admin` and the
`api.token` value. Keep `config.yml` and `env` out of version control.

## Choosing Wi-Fi from the web UI

A Linux node with a Wi-Fi card shows a Wi-Fi button in the status bar while a
network cable is connected. It needs `api.token` and NetworkManager. The cable
is required so that a wrong choice cannot cut you off; cameras that are only
reachable over Wi-Fi do drop when the network changes.

Run without Docker, Aerie only needs `nmcli` and permission to use it. In
Docker (the image has `nmcli`; add `networkmanager-cli` to your own
`Dockerfile.local`) the container also has to reach the host's NetworkManager:

```yaml
services:
  aerie:
    network_mode: host
    volumes:
      - /run/dbus/system_bus_socket:/run/dbus/system_bus_socket
    security_opt:
      - apparmor=unconfined   # Ubuntu's default profile blocks D-Bus
```

and the host has to allow the user Aerie runs as, here UID 65534, in
`/etc/polkit-1/rules.d/50-aerie-wifi.rules`:

```js
polkit.addRule(function (action, subject) {
  var allowed = [
    "org.freedesktop.NetworkManager.network-control",
    "org.freedesktop.NetworkManager.wifi.scan",
    "org.freedesktop.NetworkManager.settings.modify.system",
  ];
  if (subject.user == "nobody" && allowed.indexOf(action.id) >= 0) {
    return polkit.Result.YES;
  }
});
```

This lets anything running as that user on the host change its networking, and
the container can talk to the system bus. Leave it out if you do not want that:
the button then reports that NetworkManager refused.

## Running as a service without Docker

Install `bin/aerie` (and `ffmpeg`), a config at `/etc/aerie/config.yml`, and
a writable state directory. Example systemd unit:

```ini
[Unit]
Description=Aerie NVR node
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/aerie -config /etc/aerie/config.yml
EnvironmentFile=/etc/aerie/env
Restart=always
TimeoutStopSec=45
User=aerie
Group=aerie
StateDirectory=aerie
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/aerie

[Install]
WantedBy=multi-user.target
```

Set `node.settings_file: /var/lib/aerie/settings.yml` so UI changes persist.
`TimeoutStopSec` should exceed `node.shutdown_timeout` (20s default) so the
buffer can finish uploading.

## Upgrading

1. Pull the new source (or copy the new binary) and rebuild:
   `make build` or `docker compose build`.
2. Recreate the service/container. On stop, Aerie stops cameras, uploads
   what it can within `node.shutdown_timeout`, and peers take over cameras;
   `stop_grace_period`/`TimeoutStopSec` should allow that time.
3. Check `curl -s http://host:5080/api/health` and load `/aerie/`.
   `bin/aerie -version` (or `aerie -version`) prints the build version.

Settings saved in `node.settings_file`, the browser's UI preferences and
mesh/pool state survive restarts. Video in a stopped node's RAM that was not
yet uploaded is lost, as with any restart.

## Tests

```bash
make test-short                 # Go unit tests
make test                       # Go tests incl. multi-node end-to-end (ffmpeg)
cd web && npx tsc --noEmit && npm test && npm run build
```

Playwright end-to-end tests run the app in Docker on port `5080`. Create the
gitignored `config/config.yml` first:

```yaml
node: { id: aerie-e2e }
api: { listen: ":5080" }
memory: { min: 64MiB, max: 256MiB }
```

Then, with port `5080` free:

```bash
cd web
npx playwright test              # starts the compose e2e container and removes it after
```

The Playwright tests use mock routes for most states and require Docker
Compose. Screenshots for the docs live under `docs/screenshots/`.

## Android

```bash
make android      # static CLI for Termux / adb shell (bin/aerie-android-arm64)
make android-aar  # gomobile library for android/app (needs Android SDK + NDK)
```

Open `android/` in Android Studio; the app needs only the mesh secret (and
optionally a memory floor) and receives the pool from a mesh peer. See the
README Android section for details.

## Troubleshooting

| Symptom | Check |
|---|---|
| `/aerie/` returns `503` and says the UI is not built | run `make web` (or `npm ci && npm run build` in `web/`) before building the binary; `web/dist/index.html` must exist at build time |
| `401` from the API or the UI redirects to `/login` | `api.token` is set; sign in as `admin` with the token, or send `Authorization: Bearer <token>` |
| No motion analysis or events | ffmpeg must be on `PATH` (or `node.ffmpeg_path`); check Settings → Features/Detection, and the Detection page master/type/camera switches |
| The graphics card is not used | Settings → Features → Graphics card says why; see [docs/GPU.md](docs/GPU.md#when-it-is-not-used) |
| Too many motion events / events without real motion | open the Detection page and raise Sensitivity thresholds (choose **Low sensitivity** or raise Motion threshold, Minimum motion area, Minimum detection size or Minimum detection area). Higher values ignore small flickers from sensor noise, rain or night lighting; motion threshold and area changes reconnect cameras |
| Settings changes revert after restart | set `node.settings_file` to a writable path (in Docker, a mounted state directory owned by UID `65534`) |
| Mesh does not see other nodes | same `mesh.secret`, UDP `7946` open, multicast allowed on the interface; otherwise set `mesh.multicast: "off"` and add `mesh.peers: ["host:7946"]` |
| Container exits or cannot record to disk | never write inside the read-only root; mount `node.disks` and `node.settings_file` directories |
| Camera source keeps reconnecting | check the camera URL/credentials, RTSP reachability; try `source: ffmpeg` if the native RTSP reader cannot decode the stream |
| `memory.min` pressure at start | lower `memory.min`/`reserve`, raise the container limit, or let `strict_min` stay off |
| Wrong clock or timezone in the UI | set `ui.timezone` / `ui.time_format` in `nvr.config`; the UI follows those settings |

## Security notes

- Keep `api.token` and `mesh.secret` in an `env` file with mode `0600` or an
  environment manager; never commit them.
- Terminate TLS in front of Aerie when exposing it beyond a trusted LAN. The
  UI uses WebSockets (`/live/mse/api/ws`, `/ws`) and HLS/MP4 streaming, so the
  reverse proxy must allow upgrades and long-lived responses.
- Mesh heartbeats are HMAC-signed and replay-protected, but the mesh secret
  also encrypts the shared pool: treat it like a root credential.
- Run the binary/container as an unprivileged user (the Docker image uses
  UID `65534`) and keep `state/` permissions tight.
- See [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) for how the frontend,
  backend, detection pipeline and mesh work together.
