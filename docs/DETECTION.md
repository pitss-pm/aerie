# Detection and events

Aerie follows what moves and keeps each followed object as an **event**,
written in Go as a four-stage pipeline:

```
picture ─► motion boxes ─► detector ─► tracker ─► event
           (motion/)       (detect/)    (track/)   (event/)
```

- **Motion** (`internal/motion`) finds the boxes that changed. It is the gate:
  the expensive work only runs when something moves. Frames while the motion
  average is calibrating, at startup or after a light change such as night
  vision, and those after it until one is clean (at most 15), are learned
  without reporting boxes or creating events.
- **Detection** (`internal/detect`) turns a picture into objects. A `Model`
  is pluggable: it takes an NCHW float picture and returns raw tensors, which
  are decoded from YOLO v5/v8 output, filtered and merged by NMS. When no
  model is set up, the motion boxes themselves are the detections, labelled
  `motion`, so tracking and events work without any model.
- **Tracking** (`internal/track`) matches detections to tracks using a
  distance based on the shift of the bottom centre relative to the size, plus
  the change in width and height; it estimates each box edge with a two-state
  Kalman filter, gives every track a random ID, and marks a box that stays in
  place as stationary.
- **Events** (`internal/event`) keep each track from start to end: score (the
  median of the last ten), top score, box, zones entered, a thumbnail and
  snapshot as JPEG, the range of the recording, and any matched faces
  (`faces`: person id, name, known flag, match score) with an optional `face`
  filter. Faces and the people counter are described in
  [docs/FACES.md](FACES.md).

## Object detector

Without one, motion boxes are the detections. With one, objects are looked for
where something moved and where objects are already followed, and only they
become events:

```yaml
node:
  detector:
    url: http://127.0.0.1:5090
    labels: [person, bicycle, car, motorcycle, dog, cat]  # the default
    min_score: 0.5   # least score a detection is followed with
    threshold: 0.7   # score an object must reach to become an event
```

`detector/detector.py` is that server. It needs OpenVINO and an SSD model, both
of which the Frigate image carries, so it can run from that image:

```bash
docker run -d --name aerie-detector --restart unless-stopped \
  --network host --device /dev/dri -v ./detector:/detector:ro \
  --entrypoint python3 ghcr.io/blakeblackshear/frigate:stable /detector/detector.py
```

It listens on 127.0.0.1:5090 and uses the GPU when there is one (`DEVICE`,
`HOST`, `PORT`, `MODEL` and `LABELS` override that). While it does not answer,
motion events are kept instead.

On an NVIDIA or AMD card, or to use a YOLOX model, see
[GPU.md](GPU.md#object-detector).

### Counting a person once across cameras

`detector/fetch-reid.sh` downloads Intel's
`person-reidentification-retail-0288` model into `detector/models`. With it
there (mount the `detector` folder as above, or set `REID_MODEL`), the node
takes a fingerprint of each person it follows, and a camera group counts alike
people on different cameras once. `node.detector.same_person` (default 0.6, up
to 1) is how alike they must be; lower merges more readily. The default has not
been tuned on real cameras. Fingerprints stay in memory, so cameras recorded by
different machines are matched only by named faces.

### Face models

`detector/fetch-faces.sh` downloads three face models into `detector/models`;
restart the detector afterwards. See [FACES.md](FACES.md#face-models).

## Events, pictures and clips

An event's pictures are those of its best score. Faces are looked for in a
full-size picture decoded from the video in memory, in the upper part of the
person. A clip is the recordings from 5 seconds before the event to 5 seconds
after it, including the file still being written.

Ended events are saved once a minute, and on shutdown, to the storage that
holds the recordings (Google Drive, S3 or disk), with their thumbnails. Other
storage types keep events in memory only.

## API

Events API, on the node's API port:

| Route | What |
|---|---|
| `GET /api/events` | list, newest first: `cameras`, `labels`, `zones`, `face` (person id), `after`, `before`, `limit` |
| `GET /api/events/summary` | counts per day, camera, label and zones (`face` narrows to one person) |
| `GET /api/events/{id}` | one event |
| `GET /api/events/{id}/thumbnail.jpg` | the object |
| `GET /api/events/{id}/snapshot.jpg` | the picture around it |
| `GET /api/events/{id}/clip.mp4` | its recordings as one MP4 |
| `DELETE /api/events/{id}` | drop the event, keep the recordings |

The websocket (`/ws`) pushes `new`, `update` and `end` messages on the
`events` topic, as the web UI expects.

## Settings

In the web UI, detection settings live on the **Detection** page
(`/aerie/#/detection`, linked from the nav rail and from Settings › Features):

- **Enable detection** - master switch. Off stops motion analysis, tracked
  objects and events; recordings and uploads continue. Child switches are
  disabled while it is off and keep their values.
- **Sensitivity** - presets (High sensitivity, Balanced, Low sensitivity) plus
  four exact thresholds. Lower values are more sensitive; higher values ignore
  small flickers from sensor noise, rain or night lighting, so fewer false
  motion events are kept. Zero or missing values mean the defaults.
  - `motion_threshold` (Motion threshold, 1-255): pixel brightness change
    needed to count as motion. Default 30; higher = less sensitive.
  - `motion_contour_area` (Minimum motion area, 1-10000 at the analysis frame
    height): smallest changed patch kept. Default 10; higher ignores small
    noise.
  - `detection_min_share` (Minimum detection size, 0-1 share of the picture,
    shown as a percent in the UI, e.g. 0.3% = 0.003): smallest detected motion
    box before tracking/events. Default 0.001 (0.1%); higher filters small
    moving noise.
  - `detection_min_area` (Minimum detection area, 0-1000000 analysed pixels):
    smallest box kept. 0 uses the camera's `detection.min_area` and the size
    share only.
- **Detection types** - built-in "Motion detection" (labelled `motion`) plus
  one card for each label from `GET /api/labels`. Missing labels stay on;
  only an explicit false drops detections with that label before tracking.
- **Detection stages** - "Analyse video for motion" (`motion`),
  "Follow what moves" (`detection`) and "Keep events" (`events`), with
  contextual warnings when one is off.
- **Detection by camera** - one switch per camera from `settings.cameras`;
  off skips motion analysis and detection for that camera only.
- **Live activity** - summary tiles, pipeline flow, label mix and a recent
  detections feed from `/api/events`, `/api/events/summary` and
  `/api/aerie/overview` (5 s serial poll, paused while hidden).
- **People counter, camera groups and faces** - in the same
  `extras` block, `people` switches the people counter on (default off;
  observations are still recorded while off), `groups` maps a group name to
  camera names (trimmed 1-64 character names, unique cameras known in the
  pool), and `sensitivity` adds:
  - `face_min_size` (8-1000 px, default 24): smallest face detected.
  - `people_min_similarity` (0-1, default 0.70): cosine similarity needed to
    call two faces the same person; higher is stricter.
  - `people_window_seconds` (1-3600, default 30): how long a face
    observation counts toward the people counter.

  `GET /api/aerie/settings` always includes the effective values plus
  `people` and `groups` (`{}` when empty). Changing people, groups or the
  face thresholds does not reconnect cameras; only motion threshold/area
  and the switches do. Group validation failures return HTTP 400 with a
  message and change nothing. `GET /api/aerie/people` returns per-camera and
  per-group counts (`enabled: false` with empty `cameras`/`groups` while
  off), `GET /api/aerie/faces` lists known and unknown people, and
  `/api/aerie/faces/{id}` serves a person's live cameras and recordings; the
  full contract and the pure-Go face pipeline are in
  [docs/FACES.md](FACES.md).

The page keeps a draft until **Save changes** (`PUT /api/aerie/settings/extras`
with `enabled`, `motion`, `detection`, `events`, `people`, `types`, `cameras`,
`groups` and `sensitivity`), with **Reset**, a dirty indicator and a `beforeunload` warning.
`sensitivity` is `{motion_threshold, motion_contour_area, detection_min_share,
detection_min_area, face_min_size, people_min_similarity,
people_window_seconds}`. A missing value means on for the switches, a missing
`sensitivity` block (or zero fields) keeps the defaults, and a missing
`people` is off, so older payloads that only send `motion`, `detection` and
`events` keep working. Invalid sensitivity ranges and invalid camera groups
are rejected with HTTP 400 and nothing is saved or applied. Changing the
master switch, motion analysis, a camera's switch or the motion sensitivity
(motion threshold or minimum motion area) reconnects cameras; type-only
changes, detection box thresholds (minimum detection size or area), the
people counter, camera groups and face sensitivity do not.
`GET /api/aerie/settings` returns the effective sensitivity values in
`extras.sensitivity`. Settings › Features keeps the "What these settings add
up to" summary and links to the Detection page with a read-only status
summary.

Each camera can also set `motion.threshold`, `motion.contour_area`,
`detection.enabled`, `detection.events` and `detection.min_area` in the
configuration; non-zero sensitivity values from the Detection page override
the motion threshold/contour area and detection minimum area. Per-camera
limits in settings control how many events are kept and for how long.
Lowering a memory limit uploads what is waiting first.

## Not implemented yet

- Object models run in Go: detection uses the separate detector above. The
  decode/letterbox/NMS code is ready for a YOLO `Model` backend.
- Zones from the configuration are not drawn on events yet.
- Review items, saved clips and the explore/search pages.
- Face recognition uses the pure-Go cascade and patch embedding described in
  [docs/FACES.md](FACES.md); neural face embeddings, multi-node people counts
  and cross-camera identity tracking beyond similarity clustering are not
  implemented.

## Pause on battery

`Pause on battery` on the Detection page (`pause_on_battery`, off by default)
stops motion, object, face and sound detection while the device runs on its
battery. Cameras reconnect when the charger is unplugged or returns; recording
and uploads carry on. A device that reports no battery is never paused, which
includes a desktop on a UPS that does not show as one.
