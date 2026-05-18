import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadSnapshot,
  mergeCameras,
  parseStreamStatus,
  snapshotFilename,
  snapshotUrl,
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
});

describe("live helpers", () => {
  it("merges overview figures into the matching camera by name", () => {
    const merged = mergeCameras([camera, { name: "garage", running_here: false }], [overview]);
    expect(merged[0].overview).toEqual(overview);
    expect(merged[1].overview).toBeUndefined();
    expect(mergeCameras([camera], undefined)[0].overview).toBeUndefined();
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
