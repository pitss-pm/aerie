import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearAudioCache,
  downloadSnapshot,
  elsewhereNode,
  liveCameraHref,
  mergeCameras,
  parseStreamStatus,
  playableHere,
  prettyCameraName,
  snapshotFilename,
  snapshotUrl,
  streamHasAudio,
  supportsAudio,
  tileState,
  whereActive,
  whereAssigned,
  type LiveCamera,
  type OverviewCamera,
} from "./live";
import { jsonResponse, stubFetch } from "../test/helpers";
import type { Camera } from "../types";

const camera: Camera = { name: "front", running_here: true };
const overview: OverviewCamera = {
  name: "front",
  owner: "lab",
  active: "lab",
  rate: 250000,
  motion: true,
  fps: 24,
  upload: true,
  on: true,
  memory_bytes: 1024,
  pending_bytes: 0,
  pending_segments: 0,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearAudioCache();
});

describe("live helpers", () => {
  it("merges overview figures into the matching camera by name", () => {
    const merged = mergeCameras([camera, { name: "garage", running_here: false }], [overview]);
    expect(merged[0].overview).toEqual(overview);
    expect(merged[1].overview).toBeUndefined();
    expect(mergeCameras([camera], undefined)[0].overview).toBeUndefined();
  });

  it("prettifies camera names for display", () => {
    expect(prettyCameraName("front_yard")).toBe("Front Yard");
    expect(prettyCameraName("cpplus_55")).toBe("Cpplus 55");
    expect(prettyCameraName("cam0")).toBe("Cam0");
    expect(prettyCameraName("front")).toBe("Front");
    expect(prettyCameraName("side-yard")).toBe("Side Yard");
    expect(prettyCameraName("")).toBe("");
  });

  it("classifies tiles as live, connecting, error, disabled, elsewhere or unassigned", () => {
    const base: LiveCamera = { name: "front", running_here: true };
    expect(tileState({ ...base, runtime: { state: "streaming", source: "rtsp", fps: 20, restarts: 0 } })).toBe("live");
    expect(tileState({ ...base, runtime: { state: "starting", source: "rtsp", fps: 0, restarts: 0 } })).toBe("connecting");
    expect(tileState({ ...base, runtime: { state: "error", source: "rtsp", fps: 0, restarts: 1 } })).toBe("error");
    expect(tileState({ ...base, overview: { ...overview, on: false } })).toBe("disabled");
    expect(tileState({ ...base, running_here: false, overview: { ...overview, active: "nvr-b" } })).toBe("elsewhere");
    expect(tileState({ ...base, running_here: false, owner: "nvr-b" })).toBe("elsewhere");
    expect(tileState({ ...base, running_here: false })).toBe("unassigned");
    expect(playableHere({ ...base, runtime: { state: "error", source: "rtsp", fps: 0, restarts: 1 } })).toBe(true);
    expect(playableHere({ ...base, overview: { ...overview, on: false } })).toBe(false);
    expect(elsewhereNode({ ...base, running_here: false, overview: { ...overview, active: "nvr-b" }, owner: "nvr-a" })).toBe("nvr-b");
    expect(elsewhereNode({ ...base, running_here: false, owner: "nvr-a" })).toBe("nvr-a");
    expect(elsewhereNode({ ...base, running_here: false })).toBe("another node");
  });

  it("separates the active recorder from the owner assignment", () => {
    const base: LiveCamera = { name: "front", running_here: false };
    const active = { ...base, owner: "nvr-b", overview: { ...overview, name: "front", owner: "nvr-a", active: "nvr-b" } };
    expect(whereActive(active)).toBe("nvr-b");
    expect(whereAssigned(active)).toBe("nvr-a");
    expect(tileState(active)).toBe("elsewhere");

    const ownerOnly = { ...base, owner: "nvr-b", overview: { ...overview, name: "front", owner: "nvr-b", active: "" } };
    expect(whereActive(ownerOnly)).toBe("");
    expect(whereAssigned(ownerOnly)).toBe("nvr-b");
    expect(tileState(ownerOnly)).toBe("elsewhere");

    const poolOwner = { ...base, owner: "lab" };
    expect(whereActive(poolOwner)).toBe("");
    expect(whereAssigned(poolOwner)).toBe("lab");

    const disabled = { ...base, owner: "lab", overview: { ...overview, owner: "lab", active: "", on: false } };
    expect(tileState(disabled)).toBe("disabled");
    expect(whereActive(disabled)).toBe("");
  });

  it("builds deep links to the expanded camera", () => {
    expect(liveCameraHref("front_yard", "/aerie/")).toBe("/aerie/#/?camera=front_yard");
    expect(liveCameraHref("front yard", "/")).toBe("/#/?camera=front%20yard");
  });

  it("detects audio only when stream metadata advertises it", async () => {
    expect(streamHasAudio(null)).toBe(false);
    expect(streamHasAudio({})).toBe(false);
    expect(streamHasAudio({ producers: [{ medias: ["video, recvonly"] }], consumers: [] })).toBe(false);
    expect(streamHasAudio({ producers: [{ medias: ["video, recvonly", "audio, recvonly"] }], consumers: [] })).toBe(true);
  });

  it("caches stream audio support and treats failures as no audio", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.endsWith("/streams/here")) {
        return jsonResponse({ producers: [{ medias: ["video, recvonly", "audio, recvonly"] }], consumers: [] });
      }
      if (url.endsWith("/streams/broken")) return jsonResponse({ message: "nope" }, 501, "Not Implemented");
      return { status: 404, ok: false, json: async () => ({ message: "missing" }) } as unknown as Response;
    });

    await expect(supportsAudio("here")).resolves.toBe(true);
    await expect(supportsAudio("here")).resolves.toBe(true);
    await expect(supportsAudio("missing")).resolves.toBe(false);
    await expect(supportsAudio("broken")).resolves.toBe(false);
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/streams/here"))).toHaveLength(1);
  });

  it("treats rejected or unparseable stream metadata as no audio", async () => {
    stubFetch((url) => {
      if (url.endsWith("/streams/throws")) throw new Error("offline");
      return { status: 200, ok: true, json: async () => { throw new Error("not json"); } } as unknown as Response;
    });
    await expect(supportsAudio("throws")).resolves.toBe(false);
    await expect(supportsAudio("badjson")).resolves.toBe(false);
  });

  it("builds snapshot URLs with an encoded camera name", () => {
    expect(snapshotUrl("front")).toBe("/api/cameras/front/latest.jpg");
    expect(snapshotUrl("front yard")).toBe("/api/cameras/front%20yard/latest.jpg");
  });

  it("names snapshots safely with the local time", () => {
    expect(snapshotFilename("front yard", new Date(2026, 11, 22, 15, 4, 5))).toBe("front_yard-20261222-150405.jpg");
    expect(snapshotFilename("cam/0", new Date(2026, 0, 2, 3, 4, 5))).toBe("cam_0-20260102-030405.jpg");
  });

  it("downloads latest.jpg through a temporary link", async () => {
    const fetchMock = stubFetch(() => ({
      status: 200,
      ok: true,
      blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }),
    }) as unknown as Response);
    const createObjectURL = vi.fn(() => "blob:snapshot");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    let clicked: HTMLAnchorElement | undefined;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked = this;
    });

    const name = await downloadSnapshot("front yard");

    expect(fetchMock).toHaveBeenCalledWith("/api/cameras/front%20yard/latest.jpg");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clicked?.href).toBe("blob:snapshot");
    expect(clicked?.download).toBe(name);
    expect(name).toMatch(/^front_yard-\d{8}-\d{6}\.jpg$/);
  });

  it("reports when a camera has no snapshot", async () => {
    stubFetch(() => jsonResponse({ message: "camera is not streaming on this node" }, 404, "Not Found"));
    await expect(downloadSnapshot("front")).rejects.toThrow("This camera has no picture on this node");
  });

  it("reports other snapshot failures with their status", async () => {
    stubFetch(() => jsonResponse({ message: "no ffmpeg" }, 501, "Not Implemented"));
    await expect(downloadSnapshot("front")).rejects.toThrow("The snapshot could not be made (501)");
  });

  it("treats unknown player states as errors", () => {
    expect(parseStreamStatus("live")).toBe("live");
    expect(parseStreamStatus("paused")).toBe("paused");
    expect(parseStreamStatus("something else")).toBe("error");
  });
});
