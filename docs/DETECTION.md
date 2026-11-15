# Detection and events

Aerie follows what moves and keeps each followed object as an **event**,
written in Go. The pipeline is the same shape as
the standard pipeline:

```
picture ─► motion boxes ─► detector ─► tracker ─► event
           (motion/)       (detect/)    (track/)   (event/)
```

- **Motion** (`internal/motion`) finds the boxes that changed, as the NVR's
  improved motion detector does. It is the gate: the expensive work only runs
  when something moves.
- **Detection** (`internal/detect`) turns a picture into objects. A `Model`
  is pluggable: it takes an NCHW float picture and returns raw tensors, which
  are decoded from YOLO v5/v8 output, filtered and merged by NMS. When no
  model is set up, the motion boxes themselves are the detections, labelled
  `motion`, so tracking and events work without any model.
- **Tracking** (`internal/track`) matches detections to tracks with the NVR's
  distance (shift of the bottom centre relative to the size, plus the change
  in width and height), estimates each box edge with a two-state Kalman
  filter, gives every track a random ID, and marks a box that stays in place
  as stationary.
- **Events** (`internal/event`) keep each track from start to end: score (the
  median of the last ten), top score, box, zones entered, a thumbnail and
  snapshot as JPEG, and the range of the recording. They live in memory and
  the oldest go first, as video does.

## API

support, on the node's API port:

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
`events` topic, as the UI expects.

## Settings

In the web UI, detection settings live on the **Detection** page
(`/aerie/#/detection`, linked from the nav rail and from Settings › Features):

- **Enable detection** - master switch. Off stops motion analysis, tracked
  objects and events; recordings and uploads continue. Child switches are
  disabled while it is off and keep their values.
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
with `enabled`, `motion`, `detection`, `events`, `types` and `cameras`), with
**Reset**, a dirty indicator and a `beforeunload` warning. A missing value
means on, so older payloads that only send `motion`, `detection` and `events`
keep working. Changing the master switch, motion analysis or a camera's
switch reconnects cameras; type-only changes do not. Settings › Features keeps
the "What these settings add up to" summary and links to the Detection page
with a read-only status summary.

Each camera can also set `detection.enabled` and `detection.events` in the
configuration, and limits in its settings: how many events are kept and for
how long. Lowering a memory limit uploads what is waiting first.

## Not implemented yet

- Object models: a `Model` backend that runs a network in Go is not set up,
  so detections are motion boxes for now. The decode/letterbox/NMS code is
  ready for YOLO output.
- Zones from the configuration are not drawn on events yet.
- Review items, saved clips and the explore/search pages.
