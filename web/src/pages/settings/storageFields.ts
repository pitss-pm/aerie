// Storage backends the page can edit, and the fields each one needs. This is
// the same map the static Settings page used.

import type { SettingsData } from "./types";

export type FieldSpec = [name: string, label: string, how?: string];

export const FIELDS: Record<string, FieldSpec[]> = {
  disk: [["path", "Disk", "disk"]],
  gdrive: [
    ["client_id", "Client ID"],
    ["client_secret", "Client secret", "secret"],
    ["refresh_token", "Refresh token", "secret"],
    ["folder_id", "Folder ID", "optional"],
  ],
  onedrive: [
    ["client_id", "Client ID"],
    ["client_secret", "Client secret", "secret optional"],
    ["refresh_token", "Refresh token", "secret"],
    ["drive_id", "Drive ID", "optional"],
    ["tenant", "Tenant", "optional"],
  ],
  dropbox: [
    ["client_id", "App key"],
    ["client_secret", "App secret", "secret optional"],
    ["refresh_token", "Refresh token", "secret"],
  ],
  s3: [
    ["endpoint", "Address"],
    ["bucket", "Bucket"],
    ["region", "Region", "optional"],
    ["access_key", "Access key", "secret"],
    ["secret_key", "Secret key", "secret"],
    ["path_style", "Bucket name in the path", "check"],
  ],
  webdav: [
    ["url", "Address"],
    ["username", "User name", "optional"],
    ["password", "Password", "secret optional"],
  ],
  azure: [["container_url", "Container SAS address", "secret"]],
  discard: [],
};

export const NAMES: Record<string, string> = {
  gdrive: "Google Drive",
  onedrive: "OneDrive",
  dropbox: "Dropbox",
  s3: "S3 (AWS, MinIO, R2, B2…)",
  webdav: "WebDAV (Nextcloud, NAS…)",
  azure: "Azure Blob Storage",
  disk: "Disk of this server",
  discard: "Memory only, keep nothing",
};

// Kind order in the select, also the order GET /api/aerie/settings uses.
export const KINDS = ["gdrive", "onedrive", "dropbox", "s3", "webdav", "azure", "disk", "discard"];

// The kinds Aerie can play back and clean up itself.
export const MANAGED = ["gdrive", "s3", "disk"];

export type FieldValues = Record<string, string | boolean>;

const isSecret = (how: string) => how.includes("secret");

export function formFor(settings: SettingsData, kind: string) {
  return settings.kinds.find((k) => k.type === kind);
}

// initialFields fills the editor when a kind is selected, the same way the
// static drawFields() built its inputs from the saved form for that kind.
export function initialFields(settings: SettingsData, kind: string): FieldValues {
  const form = formFor(settings, kind);
  const out: FieldValues = {};
  for (const [name, , how = ""] of FIELDS[kind] ?? []) {
    if (how === "disk") {
      out[name] = form?.path || settings.disks.find((d) => !d.error)?.path || "";
    } else if (how === "check") {
      out[name] = Boolean(form?.[name as keyof typeof form]);
    } else if (isSecret(how)) {
      out[name] = "";
    } else {
      const value = form?.[name as keyof typeof form];
      out[name] = typeof value === "string" ? value : "";
    }
  }
  return out;
}

export function kindNote(settings: SettingsData, kind: string): { type: "warning" | "info"; text: string } | undefined {
  if (kind === "disk" && !settings.disks.length) {
    return { type: "warning", text: "No disks are offered yet. List folders in node.disks to choose one here." };
  }
  if (kind === "disk" && settings.mesh) {
    return { type: "warning", text: "A local disk cannot be used in a mesh, as the other devices could not write to it." };
  }
  if (kind === "discard") {
    return { type: "warning", text: "Only the last moments of video exist, in memory. Nothing can be played back later." };
  }
  if (!FIELDS[kind]) {
    return { type: "info", text: "This storage is set in the configuration file." };
  }
  if (!MANAGED.includes(kind)) {
    return { type: "info", text: "Aerie can store video here, but not play it back or delete it yet." };
  }
  return undefined;
}
