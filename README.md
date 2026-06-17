# Aerie

<img src="web/logo.svg" alt="Aerie" width="110">

Aerie records network cameras **into memory** and uploads them to **cloud
storage**. Unless you choose a local disk as the storage, it keeps nothing on
the device: no recording directory, no database, no cache, no temp files. Phones, Raspberry Pis and servers on the
same network form a **leaderless mesh**: they share the camera pool between
them and pick up a device's cameras when that device dies.

Aerie is a cloud-first, self-hosted NVR written in Go.
See [NOTICE](NOTICE) for license details.

```
 cameras (RTSP / HTTP / anything ffmpeg reads)
     │
     ▼
┌──────────── node (phone, Pi, server) ─────────────┐      ┌───────────────┐
│ source ─► TS segmenter ─► RAM ring ─► uploader ───┼────► │ S3 / R2 / B2 / │
│ (native RTSP    (cuts on       (memory     (retry, │      │ MinIO / GCS /  │
│  or ffmpeg pipe) keyframes)    governor)   backoff)│      │ HTTP PUT       │
│                          │                         │      └───────────────┘
│                          └─► API: live view, stats │
└──────────────▲────────────────────────────────────┘
               │ signed UDP heartbeats (multicast + unicast gossip)
               ▼
        other nodes: same deterministic placement, no leader
```

## What it does

- **Finds more cameras.** With `discovery.auto` (or Settings > Cameras),
  devices on the cameras' subnet that use the same RTSP software, port and
  path, and send H.264 or H.265, are added and recorded with the same
  settings. A password is only sent to such a device, and never in clear text.
  Removed cameras stay removed.
- **No local storage needed.** Unless the storage is set to `disk`, video goes from a camera socket (or an ffmpeg pipe)
  into RAM and from RAM to the cloud. Configuration can come from stdin, an
  HTTP(S) URL, an environment variable or a read-only mount. Logs go to
  stderr. Traced with `strace` while recording through both the native RTSP
  reader and ffmpeg: Aerie and its ffmpeg child issued no file write,
  create, rename or delete. They only read `/proc`, cgroup limits and shared
  libraries.
- **Memory that adapts.** A governor sets the buffer budget to a share of
  what the system (or the container's cgroup) has free, between a
  **minimum you set** and an optional maximum, and recomputes it every few
  seconds. When memory runs short, Aerie evicts in this order: uploaded
  video kept for live view (the "hot window") goes first, then unuploaded
  video, lowest priority camera and oldest segment first. The Go GC is told
  the budget too (`GOMEMLIMIT`).
- **Configurable per camera.** You choose how long recent video stays in RAM
  after upload, how much unuploaded video a camera may hold while the cloud
  is down, its eviction and upload priority, whether it uploads at all
  (memory-only cameras for live view), its segment length and its audio.
- **Self-contained segments.** The stream is cut into MPEG-TS segments that
  start with PAT/PMT and a keyframe, so each object in the bucket plays on
  its own. The tests decode every segment with ffprobe for H.264 and H.265.
- **Decentralized mesh.** Nodes discover each other by UDP multicast. Where
  multicast is blocked, they use static peers plus gossip. Heartbeats are
  HMAC-signed with a shared secret and protected against replay. Each node
  computes the same camera placement from the same member list (weighted
  rendezvous hashing with bounded load), so there is no leader or server
  and no election.
- **Failover and rebalancing.** When a node goes silent, its cameras move to
  the survivors within about `failure_timeout`. When a node joins, it takes
  its fair share **make-before-break**: the old owner keeps recording until
  the new one reports the camera live. Phones on low battery hand off
  their cameras. Nodes with more memory get more cameras, and cameras can be
  pinned to nodes by label or need ffmpeg.
- **One pool, edited anywhere.** The camera pool and storage settings are
  shared over the mesh, encrypted with AES-GCM under the mesh secret.
  `PUT /api/pool` on any node, or `Mobile.updatePool()` on a phone, spreads
  to every node. The pool is never persisted.
- **Android.** The `mobile` package binds with gomobile. The `android/`
  directory has a foreground-service app that holds the multicast, Wi-Fi
  and wake locks and reports the battery. The native RTSP reader means
  phones need no ffmpeg.

## Quick start (no cameras or cloud account needed)

```bash
make build
```

```bash
./bin/aerie-devlab        # synthetic RTSP cameras + in-memory S3; prints a pool
```

In another terminal, put the printed `pool:` into a config and run:

```bash
AERIE_CONFIG="$(cat my-config.yml)" ./bin/aerie
```

```bash
curl -s localhost:5080/api/stats | jq .memory
```

```bash
ffplay http://localhost:5080/api/cameras/cam0/live.ts
```

For a real deployment, start from [config/config.example.yml](config/config.example.yml).

## Configuration in brief

```yaml
node:   { id: garage-pi, labels: [lan-a] }
memory: { min: 256MiB, max: 2GiB, max_percent: 50, reserve: 256MiB }
mesh:   { enabled: true, secret: "{AERIE_MESH_SECRET}" }
api:    { listen: ":5080", token: "{AERIE_API_TOKEN}" }
pool:
  version: 1
  storage: { type: s3, s3: { endpoint: https://…, bucket: cams, access_key: …, secret_key: … } }
  cameras:
    front_door:
      url: rtsp://user:{AERIE_CAM_PW}@192.168.1.20/stream1
      buffer: { hot_window: 60s, max_pending: 256MiB, priority: 10 }
```

Budget: `clamp((available + buffered − reserve) × max_percent%, min, max)`.

Objects land at
`<prefix>/<camera>/YYYY/MM/DD/HH/<UTC start>_<node>_<seq>.ts`, with the
camera, node, start, end and keyframe flag as object metadata.

## extended API and web UI

Aerie can also serve the NVR API and static UI. With `nvr.config` and `nvr.ui_dir`
set it reads an NVR `config.yml` and serves the static web UI with live view.
[docs/FEATURES.md](docs/FEATURES.md) lists what works and what does not yet.

## Web UI

Aerie's own UI is a TypeScript app (Vite, React 19, Ant Design) in
[`web/`](web/), served at `/aerie/`. `make web` builds it into `web/dist`
(generated output, not committed), which `web/web.go` embeds in the binary;
`make build` and the Dockerfiles run that build first. See
[docs/UI.md](docs/UI.md) for the pages, routing and theming.

## API

| Endpoint | |
|---|---|
| `GET /api/health` | liveness (no token) |
| `GET /api/aerie/stats` | memory, buffer, uploads, mesh members, per camera state |
| `GET /api/cameras/{name}/latest.jpg` | recent still (needs ffmpeg) |
| `GET /api/cameras/{name}/live.ts` | live MPEG-TS from the newest keyframe in RAM |
| `GET /api/cameras/{name}/segments[/{seq}]` | segments in RAM, and their bytes |
| `GET` / `PUT /api/pool` | pool with secrets masked / replace the pool (needs `api.token`) |
| `GET /metrics` | Prometheus metrics |
| `GET /mesh/pool` | pool encrypted for mesh peers |

With `api.token` set, every endpoint except `/api/health` needs
`Authorization: Bearer <token>` (or `?token=` for players).

## Storage backends

`pool.storage.type` is one of `s3` (AWS, R2, B2, MinIO, GCS), `gdrive`,
`onedrive`, `dropbox`, `webdav` (Nextcloud, ownCloud, NAS), `azure`, `http` or
`discard`. See [docs/STORAGE.md](docs/STORAGE.md) for each one's settings.

## Android

```bash
make android-aar   # gomobile bind → android/app/libs/aerie.aar (needs SDK + NDK)
```

Then open `android/` in Android Studio. The app needs only the node part
of the config: the mesh secret, plus a memory floor if you want one. It gets
the camera pool from any node already in the mesh. For Termux or
`adb shell`, `make android` builds a static CLI.

The app's screen shows the device's traffic per second, its video memory, and a
moving wire map of the mesh with latency and hops. It needs Android 5.0 or
later. It asks to be excused from battery optimisation, points to the maker's
background settings, and starts again after a reboot if it was running. A phone
has no ffmpeg, so it detects no motion and takes cameras that want it only when
no other node can.

The app joins the mesh by itself once it has the mesh secret, and keeps the
mesh's cameras and storage login on the phone, encrypted with that secret, so
it can carry on when every other node is gone. Lose the phone and the storage
login should be revoked. Cameras are searched for on whatever networks the
phone is on, including its hotspot. On mobile data this uploads everything the
cameras record.

## Testing

```bash
make test
```

Besides unit tests (buffer eviction order, governor formula, segmenter
against real H.264/H.265, placement balance, failover churn, mesh auth,
replay protection and gossip, uploader retries), two end-to-end tests run
whole nodes against an in-process RTSP server, ffmpeg test cameras and an
in-memory S3:

- **failover**: 3 nodes, 4 cameras. Only one node starts with the pool and
  the others receive it over the mesh. The busiest node is killed, and the
  survivors take over in about 2s and keep uploading.
- **join**: 6 cameras on 2 nodes. A third node joins and the cameras
  rebalance to 2/2/2. Nothing moves between the old nodes, and every camera
  stays recorded throughout the handoff.

## Limits, stated plainly

- **Video in a dead node's RAM is lost.** That is the cost of no local
  storage. The window is roughly one segment plus upload time. Shorten it
  with smaller `segment.duration`. While the cloud is unreachable, the
  window grows to whatever is pending. The governor keeps that bounded and
  drops the lowest-priority, oldest video first.
- During a gap of up to `failure_timeout` + reconnect time after a node
  dies, its cameras are not recorded. During make-before-break handoffs,
  two nodes briefly upload the same camera, under different object keys.
- Mesh members' clocks must agree within 60s (heartbeats outside that are
  rejected as possible replays).
- Features are being implemented in Go one by one; see
  [docs/FEATURES.md](docs/FEATURES.md). Object detection, events and MQTT are
  among those still missing.
- The Android app scaffold and the Docker image have not been built in
  this repository's CI yet. The Go code cross-compiles for `android/arm64`.
