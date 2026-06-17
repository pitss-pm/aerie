import { describe, expect, it } from "vitest";
import { truncate } from "./format";
import { makeOverview, NOW, phoneNode, labNode } from "./fixtures";
import {
  cameraRows,
  elapsedText,
  emptyTracking,
  HISTORY_LIMIT,
  linkRows,
  logRows,
  LOST_TTL_MS,
  nodeConnections,
  queueRows,
  queuedUploadBytes,
  streamsOn,
  summarize,
  track,
  uploadRows,
} from "./tracking";
import type { Overview } from "./types";

describe("track", () => {
  it("records one chart sample per live node and keeps traffic and processor fallbacks", () => {
    const state = track(emptyTracking(), makeOverview(), NOW);
    expect([...state.known.keys()]).toEqual(["lab", "phone"]);
    expect(state.gone.size).toBe(0);
    expect(state.history.get("lab")).toEqual([{ at: NOW, cpu: 12.4, in: 1_200_000, out: 2_500_000 }]);
    expect(state.history.get("phone")).toEqual([{ at: NOW, cpu: 40, in: 300_000, out: 120_000 }]);
  });

  it("keeps a node that vanished for two minutes and drops it after", () => {
    const first = track(emptyTracking(), makeOverview(), NOW);
    const onlyLab: Overview = { ...makeOverview(), nodes: [structuredClone(labNode)] };
    const second = track(first, onlyLab, NOW + 2000);

    expect(second.gone.get("phone")).toMatchObject({ id: "phone", lost: NOW + 2000 });
    expect(second.history.get("lab")).toHaveLength(2);
    expect(second.history.get("phone")).toHaveLength(1);

    // Still remembered at exactly the limit, gone one millisecond later.
    expect(track(second, onlyLab, NOW + 2000 + LOST_TTL_MS).gone.has("phone")).toBe(true);
    expect(track(second, onlyLab, NOW + 2000 + LOST_TTL_MS + 1).gone.has("phone")).toBe(false);
  });

  it("drops a lost node from the lost list when it comes back and keeps its history", () => {
    const first = track(emptyTracking(), makeOverview(), NOW);
    const onlyLab: Overview = { ...makeOverview(), nodes: [structuredClone(labNode)] };
    const second = track(first, onlyLab, NOW + 2000);
    const back = track(second, makeOverview(), NOW + 4000);

    expect(back.gone.size).toBe(0);
    expect(back.history.get("phone")).toHaveLength(2);
    expect(back.history.get("phone")?.[0].at).toBe(NOW);
    expect(back.history.get("phone")?.[1].at).toBe(NOW + 4000);
  });

  it("caps the chart history at 150 samples, dropping the oldest", () => {
    let state = emptyTracking();
    const overview = makeOverview();
    for (let i = 0; i < 160; i++) state = track(state, overview, NOW + i * 2000);

    const history = state.history.get("lab")!;
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0].at).toBe(NOW + 10 * 2000);
    expect(history[history.length - 1].at).toBe(NOW + 159 * 2000);
  });
});

describe("summarize", () => {
  it("counts devices, recording cameras, video rate and upload rate", () => {
    expect(summarize(makeOverview())).toEqual({
      devices: 2,
      live: 2,
      want: 3,
      videoRate: 1_600_000,
      uploadRate: 2_500_000,
      storageName: "S3 storage",
    });
  });

  it("is all zeroes for an empty overview", () => {
    expect(summarize(makeOverview())).toMatchObject({ storageName: "S3 storage" });
    const empty = { ...makeOverview(), nodes: [], cameras: [] };
    expect(summarize(empty)).toEqual({ devices: 0, live: 0, want: 0, videoRate: 0, uploadRate: 0, storageName: "S3 storage" });
  });
});

describe("linkRows", () => {
  it("lists one row per measured link and flags loss above ten percent", () => {
    expect(linkRows(makeOverview().nodes)).toEqual([
      { key: "lab->phone", by: "lab", about: "phone", latency: "8.4 ms", hops: "2 hops", loss: 0.02, lossText: "2%", warn: false },
      { key: "phone->lab", by: "phone", about: "lab", latency: "13 ms", hops: "2 hops", loss: 0.15, lossText: "15%", warn: true },
    ]);
  });

  it("shows measuring and a dash for missing latency and hops", () => {
    const nodes = [{ ...structuredClone(labNode), links: { phone: { rtt: 0, loss: 0, hops: -1 } } }];
    expect(linkRows(nodes)[0]).toMatchObject({ latency: "measuring", hops: "–", lossText: "0%", warn: false });
    expect(linkRows([{ ...structuredClone(labNode), links: null }])).toEqual([]);
  });
});

describe("cameraRows", () => {
  it("turns every camera into a table row", () => {
    const rows = cameraRows(makeOverview());
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      key: "cam0",
      name: "cam0",
      recordedBy: "lab",
      video: "1.2 MB/s",
      memory: "150 MB (25 MB to upload)",
      queue: "2 files ready, 1 sending, 1 staged, 1 failure",
      motion: "Now",
      state: { kind: "recording", label: "✓ Recording" },
    });
    expect(rows[1]).toMatchObject({
      name: "cam1",
      recordedBy: "phone",
      video: "400 KB/s",
      memory: "50 MB",
      queue: "–",
      motion: "–",
      state: { kind: "recording", label: "✓ Recording" },
    });
    expect(rows[2]).toMatchObject({ name: "garage", recordedBy: "lab", video: "–", memory: "–", state: { kind: "error", label: "✕ connect refused" } });
    expect(rows[3]).toMatchObject({ name: "cam3", recordedBy: "lab", video: "–", state: { kind: "off", label: "Off" } });
  });

  it("marks a camera recorded by a different node than its owner as moving", () => {
    const o = makeOverview();
    o.cameras = [{ ...o.cameras[0], owner: "phone", active: "lab" }];
    expect(cameraRows(o)[0].state).toEqual({ kind: "moving", label: "Moving to phone" });
  });
});

describe("queueRows", () => {
  it("lists per device and camera memory and upload queues, sorted by camera", () => {
    const rows = queueRows(makeOverview().nodes);
    expect(rows.map((r) => r.key)).toEqual(["lab/cam0", "lab/cam9", "phone/cam1"]);
    expect(rows[0]).toMatchObject({
      device: "lab",
      camera: "cam0",
      memory: "150 MB",
      waiting: "25 MB (2 recordings)",
      ready: "10 MB",
      sending: "1 file",
      uploaded: "3.0 GB",
      failures: "2 failures",
      failureWarn: true,
    });
    expect(rows[1]).toMatchObject({ device: "lab", camera: "cam9", memory: "–", waiting: "–", ready: "–", sending: "–", uploaded: "–", failures: "–", failureWarn: false });
    expect(rows[2]).toMatchObject({ device: "phone", camera: "cam1", memory: "5 MB", waiting: "–", ready: "–", failures: "–" });
  });

  it("is empty when no node has buffers or queues", () => {
    expect(queueRows([])).toEqual([]);
    const bare = [{ ...structuredClone(labNode), load: { ...labNode.load, buffers: {}, upload_queues: [] } }];
    expect(queueRows(bare)).toEqual([]);
  });
});

describe("uploadRows", () => {
  it("shortens the file name and formats the progress", () => {
    const rows = uploadRows(makeOverview().uploads);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      camera: "cam0",
      sent: "1 MB of 4 MB",
      started: NOW - 45_000,
      attempts: 2,
    });
    expect(rows[0].file).toBe(truncate("20261222T023723.134Z_lab_1_m11_recording_long_name.ts", 34));
    expect(rows[0].file.endsWith("…")).toBe(true);
    expect(rows[0].file).toHaveLength(34);
    expect(rows[0].fullKey).toContain("recording_long_name.ts");
  });

  it("is empty when there is nothing in progress", () => {
    expect(uploadRows(undefined)).toEqual([]);
    expect(uploadRows({ in_progress: null })).toEqual([]);
  });
});

describe("logRows", () => {
  it("formats sent and failed uploads with size, result and duration", () => {
    const rows = logRows(makeOverview().uploads);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      camera: "cam0",
      ok: true,
      result: "✓ Sent",
      size: "2 MB",
      took: "0.50 s",
    });
    expect(rows[0].file).toBe(truncate("20261222T023723.134Z_lab_1_m10.ts", 30));
    expect(rows[0].when).toBe(new Date(NOW - 30_000).toLocaleTimeString());
    expect(rows[1]).toMatchObject({ camera: "cam1", ok: false, result: "✕ HTTP 500", size: "2 MB", took: "0.80 s" });
  });

  it("falls back to Failed when no error message is given", () => {
    const rows = logRows({
      log: [{ time: new Date(NOW).toISOString(), camera: "cam0", key: "cam0/clip.ts", size: 500_000_000, ok: false, duration: 1.234 }],
    });
    expect(rows[0]).toMatchObject({ result: "✕ Failed", size: "500 MB", took: "1.23 s" });
  });

  it("is empty without a log", () => {
    expect(logRows(undefined)).toEqual([]);
    expect(logRows({ log: null })).toEqual([]);
  });
});

describe("elapsedText", () => {
  it("describes how long ago something started", () => {
    expect(elapsedText(NOW - 45_000, NOW)).toBe("45 seconds ago");
    expect(elapsedText(NOW - 125_000, NOW)).toBe("2 minutes ago");
    expect(elapsedText(NOW + 5000, NOW)).toBe("0 seconds ago");
    expect(elapsedText(NaN, NOW)).toBe("–");
  });
});

describe("nodeConnections", () => {
  it("counts streams, links, clients and viewers with a breakdown", () => {
    expect(nodeConnections(labNode, 1)).toEqual({
      open: 5,
      detail: "1 camera, 1 device, 2 browsers or apps, 1 live view",
    });
    expect(nodeConnections(phoneNode, 1)).toEqual({ open: 2, detail: "1 camera, 1 device" });
    const bare = { ...structuredClone(labNode), links: null, load: { clients: 0, viewers: 0 } };
    expect(nodeConnections(bare, 0)).toEqual({ open: 0, detail: "" });
  });
});

describe("queuedUploadBytes", () => {
  it("adds ready and staged bytes and counts uploads in flight", () => {
    expect(queuedUploadBytes(labNode)).toEqual({ bytes: 12_000_000, active: 1 });
    expect(queuedUploadBytes(phoneNode)).toEqual({ bytes: 0, active: 0 });
  });
});

describe("streamsOn", () => {
  it("lists only the cameras a node is actively recording", () => {
    const o = makeOverview();
    expect(streamsOn(o.cameras, "lab").map((c) => c.name)).toEqual(["cam0"]);
    expect(streamsOn(o.cameras, "phone").map((c) => c.name)).toEqual(["cam1"]);
    expect(streamsOn(o.cameras, "nobody")).toEqual([]);
  });
});
