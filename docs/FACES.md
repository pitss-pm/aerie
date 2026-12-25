# Faces, people counter and camera groups

Aerie finds faces in event pictures, clusters them into known people and
unknown faces, and uses the same observations for a people counter. The
pipeline is implemented in pure Go in this backend: there is no separate face
service, no Python and no model download at runtime.

```
event picture ─► detect faces ─► crop + align/embed ─► match known people
 (frame luma)     (pigo cascade)  (patch + gradients)   or start an unknown cluster
                                                               │
                                     ┌─────────────────────────┴──────────────────────┐
                                     ▼                                                ▼
                         links on the event (faces)                    observations for
                         + GET /api/events?face=<id>                  the people counter
```

## Pipeline (`internal/faces`)

1. **Detection** - `faces.DetectGray` runs the embedded `facefinder` cascade
   with `github.com/esimov/pigo/core` (pure Go, MIT) over the grayscale luma
   frame that motion analysis already produces. Cascade parameters are
   `MinSize = sensitivity.face_min_size` (default 24 px), `MaxSize =
   max(w, h)`, shift 0.1, scale 1.1; overlapping detections are clustered
   with IoU 0.2, detections scoring below 20 are dropped
   (`DefaultMinScore`), and the rest are sorted strongest first.
2. **Crop and embedding** - `faces.EmbedGray` cuts a square crop around the
   detected box, resamples it by area averaging to 24x24 grayscale, removes
   mean and contrast (z-score) and appends its horizontal and vertical
   gradients. The result is an L2-normalised `Descriptor` of 1728 float32
   values. Brightness, contrast, JPEG recompression and small shifts or
   scaling of the same face keep a high cosine similarity; unrelated crops
   and noise do not.
3. **Matching and clustering** - `faces.Library.Recognize` compares each
   face's descriptor by cosine similarity (`faces.Similarity`) with every
   stored known person and unknown cluster:
   - best similarity **at least** `sensitivity.people_min_similarity`
     (default 0.70, higher is stricter) joins that person or cluster; the
     face count, last-seen time, cameras, event link and observation are
     updated and the best score is kept;
   - otherwise a new unknown cluster is created with a stable id `p_<hex>`,
     `known: false`, an empty name, and this face as its anchor embedding
     and thumbnail.
   The enrollment embedding/thumbnail stays fixed as the cluster anchor, so
   matching does not drift. The same person matched twice in one frame is
   counted and observed once, with the better score.
4. **Thumbnails** - `faces.ThumbnailGray` cuts a crop slightly larger than
   the face (1.2x), resizes to 96x96 grayscale and encodes JPEG. It is kept
   per person/cluster in memory and persisted.

### Processing triggers (`internal/node/faces.go`)

`Node.detected` queues face work without blocking the motion loop:

- when a track starts (`track.Started`);
- when a track ends (`track.Ended`);
- while a track continues (`track.Updated`), at most once every 2 seconds
  per event, so a person standing still is refreshed.

The luma frame is copied before queueing because the motion decoder reuses
its buffer. A single bounded worker goroutine (`faceQueueSize = 32`) runs
`Node.ProcessFaces`, which detects faces, builds embeddings and thumbnails,
calls `Library.Recognize` and merges the matches into the event. Frames are
dropped when the queue is full. Faces are detected and stored even while
the people counter is switched **off**; only the counter endpoint reports
disabled. Tests call `Node.ProcessFaces` directly for deterministic checks.

Every face observation carries the camera, event id, timestamp and score.
An `Updated` event refreshes the observation's time; an ended event keeps
its observation until the people window expires.

## Face models

If the detector service has the face models (`detector/fetch-faces.sh`, then
restart it), they are used instead of the pipeline above: Intel's
`face-detection-retail-0004`, `landmarks-regression-retail-0009` and
`face-reidentification-retail-0095` (Open Model Zoo, Apache-2.0). `POST
/faces` takes the upper part of a person as a full size BGR picture; each face
is turned upright by its eyes, nose and mouth and given a 256 value embedding.
Faces under 0.6 detection score or `face_min_size` are dropped. Without the
models the built-in pipeline works as before.

The embeddings' cosine is rescaled so that 0.40 reads as 0.70, which keeps the
match and merge settings meaningful for both kinds. On Intel's
`face-demographics-walking.mp4` pairs of one person had a cosine of 0.47 and up
(1st percentile) and different people under 0.3. That is one short clip.

The two kinds of embedding cannot be compared: people saved before the models
were added are not matched by them and have to be enrolled or named again.

## Merging alike faces

Every 15 minutes unknown clusters that are at least
`sensitivity.face_merge_similarity` alike (default 0.75, `1` switches it off)
are merged, into each other or into a named person. Named people are never
merged with each other. A merge cannot be undone.

A face that is at least `people_min_similarity` alike to a founding face joins
that person when it is seen, so single faces have little left to merge at a
higher threshold. Each person therefore also keeps up to 6 later looks (one
byte per value), and two people are compared by the average of all the faces
kept of them: founding faces, those taken over in merges, and later looks. An
average evens out poor pictures, where a best single match would let one poor
picture join strangers. The most alike two are merged first and then compared
as one. The survivor is the named person, else the cluster with the most faces.
It takes over the counts, cameras, events and observations, and the founding
face of the other, which later faces are matched against too.

On one home's library of 248 unnamed clusters nothing reached 0.75 by the best
single match. By averages 0.75 merged 53, of which 70% had been seen in one
event with the cluster they joined, against 3% of all pairs; 0.70 merged about
130, of which 62% had.

Clusters saved before this have no later looks until they are seen again.

## Settings


`GET /api/aerie/settings` returns, under `extras`:

```json
{
  "enabled": true, "motion": true, "detection": true, "events": true,
  "people": false,
  "types": {}, "cameras": {},
  "groups": {"outside": ["yard", "door"]},
  "sensitivity": {
    "motion_threshold": 30, "motion_contour_area": 10,
    "detection_min_share": 0.001, "detection_min_area": 0,
    "face_min_size": 24, "people_min_similarity": 0.7,
    "face_merge_similarity": 0.75, "people_window_seconds": 30
  }
}
```

`PUT /api/aerie/settings/extras` accepts optional `people`, `groups` and the
new `sensitivity` fields alongside the existing ones. Omitted values are
backward compatible: `people` defaults to `false`, `groups` to `{}`,
`face_min_size` to `24`, `people_min_similarity` to `0.70` and
`people_window_seconds` to `30`. Validation rejects:

- `face_min_size` other than 0 or 8..1000;
- `people_min_similarity` or `face_merge_similarity` outside 0..1;
- `people_window_seconds` other than 0 or 1..3600;
- group names that are empty/whitespace or longer than 64 characters
  after trimming (names are stored trimmed; duplicates after trimming are
  rejected);
- empty camera names, or cameras that are not in the node's pool;
- repeated cameras in one group (they are deduplicated, keeping order).

Invalid payloads return HTTP 400, change nothing and are not saved. Settings
persist through the existing settings file. Changing `people`, `groups` or
any face sensitivity value does **not** reconnect cameras; only motion
threshold/area, camera switches, the master detection switch and per-camera
detection switches restart them, as before.

## Face library API

All routes live under the node's API and use the normal API authentication
(bearer token and/or session cookie).

| Route | Purpose |
|---|---|
| `GET /api/aerie/faces` | list known people and unknown clusters |
| `POST /api/aerie/faces` | enroll a known person from an image, or name a cluster by `face_id` |
| `GET /api/aerie/faces/{id}` | one person with live cameras and recordings |
| `PUT /api/aerie/faces/{id}` | rename / mark a cluster known |
| `DELETE /api/aerie/faces/{id}` | delete person/cluster and its event links |
| `GET /api/aerie/faces/{id}/thumbnail.jpg` | 96x96 JPEG face crop |
| `GET /api/aerie/people` | people counter per camera and per camera group |

### List: `GET /api/aerie/faces`

```json
{"people": [{
  "id": "p_1a2b3c4d5e6f", "name": "", "known": false,
  "face_count": 4, "event_count": 2,
  "first_seen": 1730000000.0, "last_seen": 1730000100.0,
  "cameras": ["door", "yard"],
  "thumbnail_url": "/api/aerie/faces/p_1a2b3c4d5e6f/thumbnail.jpg"
}]}
```

Known people come first, then unknown clusters; within each group, most
recently seen first (ties by id). `name` is `""` for unknown clusters.
`thumbnail_url` is empty when no thumbnail exists. `face_count` counts face
observations (the enrollment image counts once), `event_count` counts linked
events.

### Person detail: `GET /api/aerie/faces/{id}`

404 when the id is unknown. Otherwise:

```json
{
  "person": { "...PersonSummary..." },
  "live": [{
    "camera": "door", "last_seen": 1730000100.0, "event_id": "evt-2",
    "thumbnail_url": "/api/aerie/faces/p_1a2b3c4d5e6f/thumbnail.jpg"
  }],
  "recordings": [{
    "event_id": "evt-2", "camera": "door",
    "start_time": 1730000000.0, "end_time": 1730000010.0,
    "score": 0.8, "label": "motion",
    "thumbnail_url": "/api/events/evt-2/thumbnail.jpg",
    "snapshot_url": "/api/events/evt-2/snapshot.jpg",
    "clip_url": "/api/events/evt-2/clip.mp4",
    "vod_url": "/vod/door/start/1729999996.000/end/1730000014.000/index.m3u8"
  }]
}
```

- `live`: cameras with a face observation of this person inside
  `people_window_seconds`, latest observation per camera, newest first.
  `thumbnail_url` is the person's face crop (always resolvable when present).
- `recordings`: linked events that still exist in the event store, newest
  first by `start_time`. `end_time` is `null` for an ongoing event; `score`
  and `label` are the event's. `vod_url` uses `from = start - 4` and
  `to = max(start + 1, (end or start) + 4)`, with three decimal places.

### Enroll: `POST /api/aerie/faces`

Body: `{"name": "...", "image": "...", "face_id": "..."}`.

- If `image` is non-empty: it is a data URL (`data:image/jpeg;base64,...` /
  `data:image/png;base64,...`) or plain base64 JPEG/PNG. The image is decoded,
  the strongest face is detected with the current `face_min_size`, embedded
  and cropped into a 96px thumbnail, and a **new known person** with `name`
  is created. Returns `{"person": PersonSummary}`. Blank name, malformed
  image, no detected face or unreadable face return 400.
- Else if `face_id` is non-empty: same as `PUT /api/aerie/faces/{id}` with
  the given name (400 for a blank name, 404 for an unknown id).
- Otherwise 400.

The JSON body limit for this route is 16 MB to fit base64 pictures.

### Rename: `PUT /api/aerie/faces/{id}`

Body `{"name": "..."}`. The name is trimmed and must be non-empty (400).
The cluster becomes `known: true`, events showing it are updated, and
`{"person": PersonSummary}` is returned. 404 for an unknown id.

### Delete: `DELETE /api/aerie/faces/{id}`

Removes the person/cluster, its observations and its faces from every event;
returns `{"success": true}`. 404 for an unknown id.

## Events with faces

Events gained an optional `faces` array, omitted when empty:

```json
"faces": [{"person_id": "p_1a2b3c4d5e6f", "name": "Alice", "known": true, "score": 0.91}]
```

Faces are merged per event keeping the best score per person and sorted
strongest first. Renaming updates `name`/`known` in the stored events;
deleting a person removes their entries.

`GET /api/events?face=<person_id>` and `GET /api/events/summary?face=<person_id>`
keep only events linked to that person, combinable with the existing filters
(`cameras`, `labels`, `zones`, `after`, `before`, `min_score`, `max_score`,
`has_clip`, `has_snapshot`, sorting and paging). A deleted person matches no
events.

## People counter: `GET /api/aerie/people`

The counter is **off by default**. While off:

```json
{"enabled": false, "updated_at": 1730000100.0, "cameras": {}, "groups": {}}
```

While on (all cameras in the pool are listed, plus every configured group,
even empty ones):

```json
{
  "enabled": true, "updated_at": 1730000100.0,
  "cameras": {
    "yard": {"count": 1, "people": [
      {"id": "p_1a2b3c4d5e6f", "name": "Alice", "known": true, "last_seen": 1730000099.0,
       "thumbnail_url": "/api/aerie/faces/p_1a2b3c4d5e6f/thumbnail.jpg"}
    ]},
    "door": {"count": 0, "people": []}
  },
  "groups": {
    "outside": {"cameras": ["yard", "door"], "count": 1, "people": [ "...one entry per person..." ]},
    "empty": {"cameras": [], "count": 0, "people": []}
  }
}
```

- Per-camera count: number of distinct person ids with a face observation on
  that camera within `people_window_seconds` before `now`.
- Group count: union of the person ids observed on any camera of the group
  within the window. Unknown clusters whose embeddings have cosine
  similarity `>= people_min_similarity` are collapsed to their most recently
  seen representative, so one stranger seen on two cameras counts once.
  Known people are always distinct people.
- `last_seen` is the latest observation time within the window, so an
  `Updated` event refreshes presence and ended events keep counting until
  the window expires.
- `people` arrays sort newest `last_seen` first, then known before unknown,
  then id. Empty lists are `[]`; `updated_at` is Unix seconds.

## Persistence

When `node.settings_file` is configured, the face library is written
best-effort to `faces.json` in the same directory as the settings file and
loaded when the node starts. It stores people and unknown clusters (ids,
names, known flag, embeddings, base64 JPEG thumbnails, counts, first/last
seen, cameras, event links) and recent observations. Writes are atomic
(temp file + rename, mode 0600) and errors leave the in-memory library
working. A corrupt file is treated as an empty library. Without a settings
file the library lives only in memory. Event thumbnails/snapshots and
recordings stay in memory/storage as before.

## Limitations

- Detection uses a single-frame frontal-face cascade on the motion analysis
  luma frame; there is no tracking of face identity across frames beyond
  event links, and faces are only sampled at event start, end and every 2s
  while an event continues.
- One embedding per face crop (no multi-crop alignment or neural
  embeddings), so profile faces or heavy occlusion may cluster separately.
- A newly observed face that is similar to two existing unknown clusters
  joins only the closest one; the merge below can bring them together later.
- Deleting an event does not remove face observations; they expire with the
  people window. People counts are computed from the node's in-memory
  observations, not shared across mesh nodes.
