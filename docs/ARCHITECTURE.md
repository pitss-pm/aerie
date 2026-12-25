# Architecture

## Packages

| Package | Role |
|---|---|
| `cmd/aerie` | the node binary |
| `cmd/aerie-devlab` | local bench: RTSP server, synthetic cameras, in-memory S3 |
| `internal/config` | YAML config, `{AERIE_*}` substitution, defaults, validation, pool hashing |
| `internal/hwaccel` | the graphics card for ffmpeg: which one, a real trial decode, and the fall back to the CPU |
| `internal/source` | camera readers: native RTSP (gortsplib → MPEG-TS in memory) and ffmpeg (stdout pipe); ffmpeg input/output presets |
| `internal/tsseg` | cuts a TS byte stream into self-contained segments on keyframes |
| `internal/buffer` | per-camera rings of segments; the store that holds them to the budget |
| `internal/memory` | the governor: budget from `/proc/meminfo` / cgroup, min/max, GC limit |
| `internal/sysmem` | reads system memory (Linux and Android) |
| `internal/upload` | sinks (S3-compatible, Google Drive, OneDrive, Dropbox, WebDAV, Azure Blob, HTTP, discard) and the retrying priority uploader |
| `internal/mesh` | membership: signed heartbeats, multicast + unicast gossip, failure detection |
| `internal/placement` | the pure function from (cameras, nodes) to an assignment |
| `internal/node` | orchestration: reconcile assignment → camera runners, handoff, pool sync |
| `internal/api` | HTTP API, live view, metrics |
| `mobile` | gomobile binding for Android/iOS |

## Data path

1. A **source** writes MPEG-TS bytes to an `io.Writer`. The native RTSP
   source depacketizes H.264/H.265 (+AAC), restores SPS/PPS (and VPS) on
   every random access point, and muxes TS with the random access indicator
   set on keyframes. The ffmpeg source runs `ffmpeg … -f mpegts pipe:1` with
   `-nostdin` and `FFREPORT` stripped from its environment.
2. The **segmenter** re-aligns 188-byte packets (and resyncs after
   garbage), tracks PAT → PMT → video PID, detects keyframes from the random
   access indicator or by scanning NAL units (H.264 IDR/SPS, H.265 IRAP/VPS/
   SPS, MPEG-2/4 headers), and calls `Cut` on the first keyframe after
   `segment.duration`. If keyframes are rarer than `segment.max_duration`,
   it forces a cut at the next frame. The cached PAT/PMT are written at the
   head of every segment.
3. The **ring** appends bytes to the open segment in 64 KiB chunks and
   accounts for every chunk it allocates. On close it trims the last
   chunk's slack and hands the segment to the uploader. Memory-only
   cameras keep it as "retained".
4. The **uploader** pops segments by (retry time, camera priority, age)
   and streams them from RAM to the sink. On failure the segment goes back
   to *pending* and is retried with exponential backoff up to
   `storage.max_backoff`. On success it becomes *uploaded* and is freed once
   it leaves the camera's `hot_window`.
5. The **store** evicts whenever usage exceeds the budget: uploaded/retained
   segments first, then pending ones (counted as dropped), each group
   lowest priority and oldest first. Open and in-flight segments are never
   evicted. `buffer.max_pending` caps each camera's unuploaded backlog on its
   own.

## Memory governor

```
headroom = MemAvailable (or cgroup limit − usage + inactive file) + buffered − reserve
budget   = clamp(headroom × max_percent / 100, memory.min, memory.max)
```

Aerie's own buffer counts as headroom, so the budget does not shrink just
because Aerie is using it. When the formula falls below `memory.min`, the
floor wins and the node reports *pressure*. Its mesh weight is then halved,
so peers take more of the cameras. The budget also sets the Go runtime's
soft memory limit (`budget × 1.25 + 64 MiB`) unless `GOMEMLIMIT` is set.

## Mesh

- **Transport:** one UDP socket. It joins the multicast group (TTL 1,
  loopback on) on every multicast-capable interface, or on the default one
  where Android forbids listing interfaces. Every heartbeat goes to the
  group, to static peers, and to every address learned from received
  heartbeats or from the `peers` list peers gossip. Two nodes that share no
  peer except a third still find each other.
- **Authentication:** `HMAC-SHA256(key = HMAC(secret, "aerie mesh auth v1"))`
  over the JSON body. Replays are rejected by a per-node
  (incarnation, sequence) watermark kept for 10 minutes after a node
  disappears, plus a ±60s timestamp window.
- **Failure detection:** a node silent for `failure_timeout` is dead. A
  newly seen node becomes eligible for cameras after `join_grace`, applied
  identically by everyone, so views converge before cameras move.
- **Placement:** weighted rendezvous hashing with bounded load
  (`(1 + 0.25) × fair share`), heaviest cameras first. Eligibility filters
  are applied first: required labels, ffmpeg availability, `max_cameras`,
  and draining (low battery) nodes, which only take cameras nobody else can.
  Weight is `node.weight`, or `2^⌊log2(budget / 128 MiB)⌋` capped at 64, so
  that small memory fluctuations do not move cameras. Same inputs give the
  same output on every node, regardless of input order.
- **Handoff:** the new owner starts immediately. The old owner stops when
  the new owner's heartbeat lists the camera as *active* (data flowing), or
  after `handoff_timeout`. A dead owner has nothing to stop.
- **Pool sync:** heartbeats carry `(pool version, pool hash)`. A node that
  sees a newer pool, ordered by version and then by hash so ties resolve the
  same everywhere, fetches `GET /mesh/pool` from that peer. It decrypts the
  pool with `AES-256-GCM(key = HMAC(secret, "aerie mesh pool v1"))`,
  validates it, and applies it in memory.

## Failure model

| Event | Effect |
|---|---|
| camera drops | runner reconnects with backoff (1s → 30s); partial segment is closed and uploaded |
| camera stalls (no bytes for 20s) | source restarted |
| cloud unreachable | segments stay in RAM and retry; governor bounds memory, dropping low-priority video first |
| node killed | its cameras move after `failure_timeout`; what was in its RAM and not uploaded is lost |
| node stopped (SIGTERM / app stop) | stops cameras, uploads the buffer within `node.shutdown_timeout`, peers take over |
| node joins | takes its share; old owners hand off make-before-break |
| network partition | each side records the cameras it can reach; duplicates are possible, gaps are not, as long as a side can reach the camera |
