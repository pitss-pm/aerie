import { describe, expect, it } from "vitest";
import {
  cameraFps,
  cameraHistoryFps,
  cameraState,
  formatDuration,
  formatTime,
  formatWhen,
  historyFps,
  historyTimes,
  known,
  metric,
  ownerText,
  percent,
  recordingDaysOf,
  recordingNode,
  relativeTime,
  stateColor,
  storageOldest,
  sumKnown,
} from "./system";
import type { CameraStatus } from "../hooks/useSystemStatus";

const camera = (over: Partial<CameraStatus>): CameraStatus => ({
  name: "cam",
  url: "rtsp://example/cam",
  running_here: false,
  ...over,
});

describe("number helpers", () => {
  it("treats negatives and non-finite numbers as unknown", () => {
    expect(known(0)).toBe(true);
    expect(known(12.5)).toBe(true);
    expect(known(-1)).toBe(false);
    expect(known(Number.NaN)).toBe(false);
    expect(known(undefined)).toBe(false);
    expect(metric(-1)).toBeNull();
    expect(metric(3)).toBe(3);
  });

  it("computes a clamped percentage only for a positive whole", () => {
    expect(percent(50, 200)).toBe(25);
    expect(percent(300, 200)).toBe(100);
    expect(percent(1, 0)).toBe(0);
    expect(percent(undefined, 10)).toBe(0);
    expect(percent(-5, 10)).toBe(0);
  });

  it("sums only known values and reports null when none are known", () => {
    expect(sumKnown([1, null, 2, -1, 3])).toBe(6);
    expect(sumKnown([null, undefined, -5])).toBeNull();
  });
});

describe("formatDuration", () => {
  it("shows seconds, minutes, hours and days compactly", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(59)).toBe("59s");
    expect(formatDuration(60)).toBe("1m");
    expect(formatDuration(75)).toBe("1m 15s");
    expect(formatDuration(3600)).toBe("1h");
    expect(formatDuration(3725)).toBe("1h 2m");
    expect(formatDuration(86400)).toBe("1d");
    expect(formatDuration(90000)).toBe("1d 1h");
    expect(formatDuration(undefined)).toBe("–");
    expect(formatDuration(-1)).toBe("–");
  });
});

describe("time helpers", () => {
  it("formats dates, falls back to never for bad values and shows relative time", () => {
    const iso = "2026-12-22T08:20:00Z";
    expect(formatWhen(iso)).toBe(new Date(iso).toLocaleString());
    expect(formatWhen(undefined)).toBe("never");
    expect(formatWhen("not a date")).toBe("never");
    expect(formatTime(iso)).not.toBe("–");
    expect(formatTime(undefined)).toBe("–");
    const now = new Date(iso).getTime() + 30_000;
    expect(relativeTime(iso, now)).toBe("30s ago");
    expect(relativeTime(iso, now + 90_000)).toBe("2m ago");
    expect(relativeTime(iso, now + 3 * 3600_000)).toBe("3h ago");
    expect(relativeTime(iso, now + 2 * 86400_000)).toBe("2d ago");
    expect(relativeTime(iso, new Date(iso).getTime() - 1000)).toBe("just now");
    expect(relativeTime(undefined)).toBe("never");
  });
});

describe("derived lists", () => {
  it("finds the earliest archived recording across cameras", () => {
    expect(
      storageOldest({
        cam0: { oldest: "2026-12-21T10:00:00Z" },
        cam1: { oldest: "2026-12-20T10:00:00Z" },
        cam2: { oldest: "bad" },
        cam3: {},
      }),
    ).toBe("2026-12-20T10:00:00Z");
    expect(storageOldest({})).toBeUndefined();
    expect(storageOldest(undefined)).toBeUndefined();
  });

  it("lists recording days in order and drops false entries", () => {
    expect(recordingDaysOf({ "2026-12-22": true, "2026-12-20": true, "2026-12-21": false })).toEqual([
      "2026-12-20",
      "2026-12-22",
    ]);
    expect(recordingDaysOf(undefined)).toEqual([]);
  });

  it("turns server stats history into camera and motion FPS series", () => {
    const fps = historyFps([
      { cameras: { a: { camera_fps: 25, process_fps: 2 }, b: { camera_fps: 15, process_fps: 1 } } },
      { cameras: { a: { camera_fps: 24, process_fps: 1.5 } } },
      {},
    ]);
    expect(fps.camera).toEqual([40, 24, 0]);
    expect(fps.detect).toEqual([3, 1.5, 0]);
    expect(historyFps(undefined)).toEqual({ camera: [], detect: [] });
  });

  it("sums measured camera frame rates and ignores cameras not streaming here", () => {
    expect(
      cameraFps([
        camera({ running_here: true, runtime: { state: "streaming", source: "rtsp", since: "", restarts: 0, fps: 25 } }),
        camera({ name: "b", running_here: true, runtime: { state: "streaming", source: "rtsp", since: "", restarts: 0, fps: 15 } }),
        camera({ name: "c" }),
      ]),
    ).toBe(40);
    expect(cameraFps([camera({})])).toBeNull();
  });
});

describe("state and owner helpers", () => {
  it("maps runtime states to tag colours", () => {
    expect(stateColor("streaming")).toBe("success");
    expect(stateColor("error")).toBe("error");
    expect(stateColor("connecting")).toBe("warning");
    expect(stateColor("stopped")).toBe("default");
    expect(stateColor(undefined)).toBe("default");
  });

  it("says where a camera records, preferring the node that is active", () => {
    expect(ownerText(camera({ running_here: true }), { owner: "other", active: "x" })).toBe("here");
    expect(ownerText(camera({ owner: "node-b" }), { owner: "node-c", active: "node-d" })).toBe("node-d");
    expect(ownerText(camera({ owner: "node-b" }), { owner: "node-c" })).toBe("node-b");
    expect(ownerText(camera({}), { active: "node-d" })).toBe("node-d");
    expect(ownerText(camera({}))).toBe("another device");
    expect(recordingNode(camera({ owner: "edge-2" }), { active: "edge" })).toBe("edge");
    expect(recordingNode(camera({ owner: "edge-2" }))).toBe("edge-2");
  });

  it("classifies off, moving, recording, offline and unknown cameras", () => {
    expect(cameraState(camera({ running_here: true }), { owner: "lab", active: "lab", on: true })).toBe("recording");
    expect(cameraState(camera({ owner: "edge-2" }), { owner: "edge-2", active: "edge", on: true })).toBe("moving");
    expect(cameraState(camera({ owner: "edge-2" }), { owner: "edge-2", active: "edge-2", on: true })).toBe("recording");
    expect(cameraState(camera({ owner: "edge-2" }), { owner: "edge-2", active: "edge", on: false })).toBe("off");
    expect(cameraState(camera({ owner: "edge-2" }), { owner: "edge-2", active: "edge", on: false })).toBe("off");
    expect(cameraState(camera({}), { owner: "edge", on: true })).toBe("offline");
    expect(cameraState(camera({}), { on: true })).toBe("offline");
    expect(cameraState(camera({}), undefined)).toBe("unknown");
    expect(cameraState(camera({ running_here: true }), { on: false })).toBe("off");
  });

  it("pulls per-camera FPS and motion history for one camera only", () => {
    const history: { cameras?: Record<string, { camera_fps?: number; process_fps?: number }> }[] = [
      { cameras: { cam0: { camera_fps: 25, process_fps: 2 }, cam1: { camera_fps: 10, process_fps: 1 } } },
      { cameras: { cam0: { camera_fps: 24, process_fps: 1.5 } } },
      {},
      { cameras: { cam0: { camera_fps: 0, process_fps: 0 } } },
    ];
    expect(cameraHistoryFps(history, "cam0")).toEqual({ camera: [25, 24, null, 0], motion: [2, 1.5, null, 0] });
    expect(cameraHistoryFps(history, "cam1")).toEqual({ camera: [10, null, null, null], motion: [1, null, null, null] });
    expect(cameraHistoryFps(history, "missing")).toEqual({ camera: [null, null, null, null], motion: [null, null, null, null] });
    expect(cameraHistoryFps(undefined, "cam0")).toEqual({ camera: [], motion: [] });
    expect(historyTimes([{ service: { last_updated: 100 } }, {}, { service: { last_updated: 0 } }])).toEqual([100_000, undefined, undefined]);
  });
});
