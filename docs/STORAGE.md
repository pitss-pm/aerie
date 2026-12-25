# Storage backends

Set `pool.storage.type` and the block of the same name. Every backend streams
segments from memory and keeps `prefix/camera/YYYY/MM/DD/HH/…ts` as the
layout. Secrets can be `{AERIE_*}` environment references.

These backends are tested against local fake servers. Try yours with one
camera before relying on it.

## Google Drive

```yaml
storage:
  type: gdrive
  prefix: aerie
  gdrive:
    client_id: 1234.apps.googleusercontent.com
    client_secret: "{AERIE_GDRIVE_SECRET}"
    refresh_token: "{AERIE_GDRIVE_TOKEN}"
    folder_id: ""          # optional: upload into this folder
```

Enable the Drive API in a Google Cloud project, create a "Desktop app" OAuth
client, then get a token with
`rclone authorize "drive" <client_id> <client_secret>` and copy
`refresh_token` from the JSON it prints. While the OAuth consent screen is in
"Testing", Google expires refresh tokens after 7 days; publish the app to
avoid that.

## OneDrive and SharePoint

```yaml
storage:
  type: onedrive
  onedrive:
    client_id: …
    client_secret: ""      # only for confidential app registrations
    refresh_token: "{AERIE_ONEDRIVE_TOKEN}"
    drive_id: ""           # optional: a SharePoint or shared drive
    tenant: common
```

Register an app in Microsoft Entra with `Files.ReadWrite` and
`offline_access`, then use `rclone authorize "onedrive" <client_id>
<client_secret>`. Microsoft rotates refresh tokens. Aerie keeps the new one in
memory only, so after a restart it uses the configured one again, which
expires after about 90 days: renew it before then.

## Dropbox

```yaml
storage:
  type: dropbox
  dropbox:
    client_id: <app key>
    client_secret: "{AERIE_DROPBOX_SECRET}"
    refresh_token: "{AERIE_DROPBOX_TOKEN}"
```

Create a scoped app with `files.content.write`, then
`rclone authorize "dropbox" <app_key> <app_secret>`.

## WebDAV (Nextcloud, ownCloud, NAS)

```yaml
storage:
  type: webdav
  webdav:
    url: https://cloud.example.com/remote.php/dav/files/me/cams   # must exist
    username: me
    password: "{AERIE_WEBDAV_PASSWORD}"   # use an app password
```

## Azure Blob Storage

```yaml
storage:
  type: azure
  azure:
    container_url: "{AERIE_AZURE_SAS_URL}"   # container SAS with create + write
```

## A disk of this machine

```yaml
storage:
  type: disk
  disk: { path: /disks/big/aerie }
```

The only storage for which Aerie writes to a disk. It stops at 1 GB of free
space and tries again later, as with any failed upload. It cannot be used in a
mesh, since the other nodes could not reach it.

## Choosing the storage in the web UI

Settings > Storage changes the backend, after testing it. Settings > Memory
sets the memory limits, the chunk size, and how recordings are cut. Both need
`api.token`. Set `node.settings_file` to keep the choices: they win over the
configuration file, and the file has mode 0600. Secrets that are the same as in
the configuration are left out of it, so renewing a token there still works.

Disks are offered from the folders in `node.disks`. Choosing one puts an ID in
it (`_aerie/disk-id`). If another disk shows up at that path, because the right
one is not mounted, nothing is written to it.

Recordings stay where they are when the storage changes. History shows those of
the storage in use.

## File size

```yaml
storage:
  min_file_size: 8MiB   # 0 (default): each segment is its own file
  max_file_wait: 5m     # upload what there is after this long (5s to 1h)
```

A camera's segments are joined into one file once they reach `min_file_size`,
which leaves fewer files in storage. Live view and motion detection are not
delayed, but video that waits is only in memory, so a crash loses it, and
playback from storage starts later for it. Settings > Storage has both values.
At most 256 MiB.

## Upload limits

```yaml
storage:
  concurrency: 4          # uploads at once, 1 to 64
  max_upload_rate: 2MB    # a second, all uploads together; 0 (default): no limit
```

`max_upload_rate` leaves room on the connection for everything else. It is at
least 64KiB, applies to recordings (not to the small settings, event and face
files) and not to a local disk, and in a mesh each node has its own. Keep it
above what the cameras record, or video waits in memory until the oldest is
lost. Settings > Storage has both values.

## Playback and deleting old video

Aerie can list, play and delete recordings on `s3`, `gdrive` and `disk`. The
other backends only store them.

The index of recordings is kept in memory and rebuilt from the storage's
listing at start. Big archives take a while: Google Drive lists 1,000 files per
request, and a camera makes about 8,600 a day with 10 second segments.

Nothing is deleted unless you turn it on, because **deletion is permanent** and
skips the bin, which would still use up the quota:

```yaml
storage:
  retention:
    enabled: true
    days: 30          # 0 = no age limit; a camera's retain_days overrides it
    max_size: 500GiB  # 0 = no limit
    min_free: 20GiB   # gdrive: keep this much of the account free
    quiet_days: 7     # optional: video without motion goes sooner
```

With the web UI on, Settings > Storage has the same settings and a preview of what they would delete. What is saved there replaces
this configuration. It is stored beside the recordings (`aerie-settings.json`
on Google Drive, `_aerie/settings.json` elsewhere), so it survives a restart and
applies to the whole mesh. If it cannot be read, nothing is deleted.

The oldest video goes first. `max_size` and `min_free` never touch the last
hour. With `nvr.config`, cameras without `retain_days` take the configured
`record.retain.days`. In a mesh, one node does the deleting. Only files that
Aerie itself wrote are ever considered.

## Mesh note

The pool, including these credentials, is shared with mesh peers (encrypted
with the mesh secret).
