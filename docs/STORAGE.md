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

## Mesh note

The pool, including these credentials, is shared with mesh peers (encrypted
with the mesh secret).
