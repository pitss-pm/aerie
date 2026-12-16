import { describe, expect, it } from "vitest";
import { FIELDS, KINDS, MANAGED, NAMES, initialFields, kindNote } from "./storageFields";
import { makeSettings } from "./testData";

describe("storage field map", () => {
  it("keeps the supported kinds, names and field order", () => {
    expect(KINDS).toEqual(["gdrive", "onedrive", "dropbox", "s3", "webdav", "azure", "disk", "discard"]);
    expect(Object.keys(NAMES)).toEqual(KINDS);
    expect(NAMES.s3).toBe("S3 (AWS, MinIO, R2, B2…)");
    expect(NAMES.discard).toBe("Memory only, keep nothing");
    expect(MANAGED).toEqual(["gdrive", "s3", "disk"]);
    expect(FIELDS.s3.map((f) => f[0])).toEqual(["endpoint", "bucket", "region", "access_key", "secret_key", "path_style"]);
    expect(FIELDS.gdrive.map((f) => f[2] ?? "")).toEqual(["", "secret", "secret", "optional"]);
    expect(FIELDS.discard).toEqual([]);
  });
});

describe("initialFields", () => {
  it("fills saved text and checkbox values but never fills secrets", () => {
    const s = makeSettings();
    expect(initialFields(s, "s3")).toEqual({
      endpoint: "http://127.0.0.1:9186",
      bucket: "aerie",
      region: "",
      access_key: "",
      secret_key: "",
      path_style: true,
    });
    expect(initialFields(s, "gdrive")).toEqual({
      client_id: "gid",
      client_secret: "",
      refresh_token: "",
      folder_id: "",
    });
    expect(initialFields(s, "disk")).toEqual({ path: "/mnt/disk1" });
    expect(initialFields(s, "discard")).toEqual({});
    expect(initialFields(s, "http")).toEqual({});
  });

  it("falls back to the first usable disk", () => {
    const s = makeSettings({
      storage: "disk",
      disks: [
        { path: "/bad", total: 0, free: 0, error: "not available" },
        { path: "/good", total: 100, free: 50 },
      ],
      kinds: [{ type: "disk", prefix: "", path: "" }],
    });
    expect(initialFields(s, "disk")).toEqual({ path: "/good" });
  });
});

describe("kindNote", () => {
  it("explains disk, discard, unmanaged and unknown storage", () => {
    expect(kindNote(makeSettings({ disks: [] }), "disk")?.text).toBe(
      "No disks are offered yet. List folders in node.disks to choose one here.",
    );
    expect(kindNote(makeSettings({ mesh: true }), "disk")).toEqual({
      type: "warning",
      text: "A local disk cannot be used in a mesh, as the other devices could not write to it.",
    });
    expect(kindNote(makeSettings(), "discard")).toEqual({
      type: "warning",
      text: "Only the last moments of video exist, in memory. Nothing can be played back later.",
    });
    expect(kindNote(makeSettings(), "webdav")).toEqual({
      type: "info",
      text: "Aerie can store video here, but not play it back or delete it yet.",
    });
    expect(kindNote(makeSettings(), "http")).toEqual({
      type: "info",
      text: "This storage is set in the configuration file.",
    });
    for (const kind of ["gdrive", "s3", "disk"]) {
      expect(kindNote(makeSettings(), kind)).toBeUndefined();
    }
  });
});
