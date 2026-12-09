# Detection and events

Aerie follows what moves and keeps each followed object as an **event**,
written in Go as a four-stage pipeline:

```
picture ─► motion boxes ─► detector ─► tracker ─► event
           (motion/)       (detect/)    (track/)   (event/)
```

- **Motion** (`internal/motion`) finds the boxes that changed, matching the
  motion detector. It is the gate: the expensive work only runs
  when something moves.
- **Detection** (`internal/detect`) turns a picture into objects. A `Model`
  is pluggable: it takes an NCHW float picture and returns raw tensors, which
  are decoded from YOLO v5/v8 output, filtered and merged by NMS. When no
  model is set up, the motion boxes themselves are the detections, labelled
  `motion`, so tracking and events work without any model.
- **Tracking** (`internal/track`) matches detections to tracks with the
  distance calculation (shift of the bottom centre relative to the size, plus the change
  in width and height), estimates each box edge with a two-state Kalman
  filter, gives every track a random ID, and marks a box that stays in place
  as stationary.
- **Events** (`internal/event`) keep each track from start to end: score (the
  median of the last ten), top score, box, zones entered, a thumbnail and
  snapshot as JPEG, and the range of the recording. They live in memory and
  the oldest go first, as video does.

## API

Extended API, on the node's API port:

| Route | What |
|---|---|
| `GET /api/events` | list, newest first: `cameras`, `labels`, `zones`, `after`, `before`, `limit` |
| `GET /api/events/summary` | counts per day, camera, label and zones |
| `GET /api/events/{id}` | one event |
| `GET /api/events/{id}/thumbnail.jpg` | the object |
| `GET /api/events/{id}/snapshot.jpg` | the picture around it |
| `GET /api/events/{id}/clip.mp4` | its recordings as one MP4 |
| `DELETE /api/events/{id}` | drop the event, keep the recordings |

The websocket (`/ws`) pushes `new`, `update` and `end` messages on the
`events` topic, as the static UI expects.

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
  - `motion_threshold` (Motion threshold, 1–255): pixel brightness change
    needed to count as motion. Default 30; higher = less sensitive.
  - `motion_contour_area` (Minimum motion area, 1–10000 at the analysis frame
    height): smallest changed patch kept. Default 10; higher ignores small
    noise.
  - `detection_min_share` (Minimum detection size, 0–1 share of the picture,
    shown as a percent in the UI, e.g. 0.3% = 0.003): smallest detected motion
    box before tracking/events. Default 0.001 (0.1%); higher filters small
    moving noise.
  - `detection_min_area` (Minimum detection area, 0–1000000 analysed pixels):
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

The page keeps a draft until **Save changes** (`PUT /api/aerie/settings/extras`
with `enabled`, `motion`, `detection`, `events`, `types`, `cameras` and
`sensitivity`), with **Reset**, a dirty indicator and a `beforeunload` warning.
`sensitivity` is `{motion_threshold, motion_contour_area, detection_min_share,
detection_min_area}`. A missing value means on and a missing `sensitivity`
block (or zero fields) keeps the defaults, so older payloads that only send
`motion`, `detection` and `events` keep working. Invalid sensitivity ranges
are rejected with HTTP 400 and nothing is saved or applied. Changing the
master switch, motion analysis, a camera's switch or the motion sensitivity
(motion threshold or minimum motion area) reconnects cameras; type-only
changes and detection box thresholds (minimum detection size or area) do not.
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

- Object models: a `Model` backend that runs a network in Go is not set up,
  so detections are motion boxes for now. The decode/letterbox/NMS code is
  ready for YOLO output.
- Zones from the configuration are not drawn on events yet.
- Review items, saved clips and the explore/search pages.
