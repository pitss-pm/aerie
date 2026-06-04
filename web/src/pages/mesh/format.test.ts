import { describe, expect, it } from "vitest";
import {
  cameraState,
  countOf,
  cut,
  duration,
  fileName,
  flowDuration,
  hopText,
  ms,
  platformName,
  processor,
  rate,
  size,
  sum,
  traffic,
  truncate,
} from "./format";
import type { OverviewCamera, OverviewNode } from "./types";

const camera = (patch: Partial<OverviewCamera>): OverviewCamera => ({
  name: "cam",
  on: true,
  rate: 0,
  motion: false,
  ...patch,
});

const node = (load: OverviewNode["load"]): OverviewNode => ({
  id: "n1",
  self: true,
  up: 1,
  seen: 0,
  ffmpeg: true,
  draining: false,
  leader: true,
  mem_budget: 100,
  load,
});

describe("size", () => {
  it("shows whole megabytes below a gigabyte", () => {
    expect(size(0)).toBe("0 MB");
    expect(size(1_400_000)).toBe("1 MB");
    expect(size(999_000_000)).toBe("999 MB");
  });

  it("switches to gigabytes and terabytes at their boundaries", () => {
    expect(size(1_000_000_000)).toBe("1.0 GB");
    expect(size(3_200_000_000)).toBe("3.2 GB");
    expect(size(1_000_000_000_000)).toBe("1.00 TB");
    expect(size(2_500_000_000_000)).toBe("2.50 TB");
  });
});

describe("rate", () => {
  it("shows kilobytes per second below a megabyte", () => {
    expect(rate(0)).toBe("0 KB/s");
    expect(rate(999)).toBe("1 KB/s");
    expect(rate(999_999)).toBe("1000 KB/s");
  });

  it("switches to megabytes per second at a megabyte", () => {
    expect(rate(1_000_000)).toBe("1.0 MB/s");
    expect(rate(2_500_000)).toBe("2.5 MB/s");
  });
});

describe("duration", () => {
  it("picks the unit that reads best", () => {
    expect(duration(0)).toBe("0 seconds");
    expect(duration(45)).toBe("45 seconds");
    expect(duration(125)).toBe("2 minutes");
    expect(duration(7300)).toBe("2 hours");
    expect(duration(172_800)).toBe("2 days");
  });
});

describe("ms", () => {
  it("shows measuring until a round trip is known", () => {
    expect(ms(0)).toBe("measuring");
    expect(ms(undefined)).toBe("measuring");
  });

  it("keeps a decimal below ten milliseconds and rounds above", () => {
    expect(ms(5.25)).toBe("5.3 ms");
    expect(ms(15.6)).toBe("16 ms");
    expect(ms(250)).toBe("250 ms");
  });
});

describe("hopText", () => {
  it("shows a dash for unknown hops, direct for zero and a count otherwise", () => {
    expect(hopText(undefined)).toBe("–");
    expect(hopText(-1)).toBe("–");
    expect(hopText(0)).toBe("direct");
    expect(hopText(1)).toBe("1 hop");
    expect(hopText(3)).toBe("3 hops");
  });
});

describe("countOf", () => {
  it("uses the singular for one and the plural otherwise", () => {
    expect(countOf(0, "file")).toBe("0 files");
    expect(countOf(1, "file")).toBe("1 file");
    expect(countOf(2, "file")).toBe("2 files");
  });

  it("accepts an irregular plural", () => {
    expect(countOf(1, "browser or app", "browsers or apps")).toBe("1 browser or app");
    expect(countOf(3, "browser or app", "browsers or apps")).toBe("3 browsers or apps");
    expect(countOf(2, "sending")).toBe("2 sendings");
  });
});

describe("cut and truncate", () => {
  it("leaves short names alone", () => {
    expect(cut("cam0", 100)).toBe("cam0");
    expect(truncate("cam0", 34)).toBe("cam0");
  });

  it("shortens long names to fit the given width or length", () => {
    expect(cut("front-door-camera", 50, 7.2)).toBe("front…");
    expect(truncate("abcdefghij", 5)).toBe("abcd…");
    expect(cut("abc", 1)).toBe("abc");
  });
});

describe("fileName", () => {
  it("returns the last part of a key", () => {
    expect(fileName("cam0/2026/12/22/clip.ts")).toBe("clip.ts");
    expect(fileName("clip.ts")).toBe("clip.ts");
  });
});

describe("sum", () => {
  it("adds map values and treats a missing map as empty", () => {
    expect(sum({ a: 1, b: 2.5 })).toBe(3.5);
    expect(sum(undefined)).toBe(0);
    expect(sum(null)).toBe(0);
  });
});

describe("traffic", () => {
  it("uses the whole machine's interface counters when they are known", () => {
    expect(traffic(node({ net_in: 500, net_out: 300, upload: 999, cameras: { a: 1 } }))).toEqual([500, 300, true]);
  });

  it("falls back to what Aerie receives from cameras and uploads", () => {
    expect(traffic(node({ net_in: -1, net_out: -1, cameras: { a: 100, b: 200 }, upload: 50 }))).toEqual([300, 50, false]);
    expect(traffic(node({ net_in: -1, cameras: { a: 100 }, net_out: 999 }))).toEqual([100, 0, false]);
  });

  it("is all zeroes when nothing is known", () => {
    expect(traffic(node(undefined))).toEqual([0, 0, false]);
    expect(traffic(node({}))).toEqual([0, 0, false]);
  });
});

describe("processor", () => {
  it("prefers the whole machine's CPU use", () => {
    expect(processor(node({ cpu: 12.4, own: 3.1 }))).toEqual([12.4, true]);
    expect(processor(node({ cpu: 0, own: 3.1 }))).toEqual([0, true]);
  });

  it("falls back to Aerie's own share when CPU use is unknown", () => {
    expect(processor(node({ cpu: -1, own: 0.22 }))).toEqual([0.22, false]);
    expect(processor(node({ own: 5 }))).toEqual([5, false]);
  });

  it("is unknown when neither is known", () => {
    expect(processor(node({ cpu: -1, own: -1 }))).toEqual([null, false]);
    expect(processor(node(undefined))).toEqual([null, false]);
  });
});

describe("platformName", () => {
  it("maps known platform ids and keeps unknown ones", () => {
    expect(platformName("darwin")).toBe("Mac");
    expect(platformName("android")).toBe("Android");
    expect(platformName("linux")).toBe("Linux");
    expect(platformName("windows")).toBe("Windows");
    expect(platformName("plan9")).toBe("plan9");
    expect(platformName(undefined)).toBe("");
  });
});

describe("flowDuration", () => {
  it("speeds up with the rate and stays within bounds", () => {
    expect(flowDuration(1)).toBe(3);
    expect(flowDuration(200_000)).toBe(2);
    expect(flowDuration(1_000_000)).toBe(0.4);
    expect(flowDuration(2_000_000)).toBe(0.35);
  });
});

describe("cameraState", () => {
  it("is Off when the camera is disabled", () => {
    expect(cameraState(camera({ on: false, active: "lab" }))).toEqual({ kind: "off", label: "Off" });
  });

  it("is Recording when the owner records it", () => {
    expect(cameraState(camera({ owner: "lab", active: "lab" }))).toEqual({ kind: "recording", label: "✓ Recording" });
    expect(cameraState(camera({ active: "lab" }))).toEqual({ kind: "recording", label: "✓ Recording" });
  });

  it("is Moving when another node records it than its owner", () => {
    expect(cameraState(camera({ owner: "phone", active: "lab" }))).toEqual({
      kind: "moving",
      label: "Moving to phone",
    });
  });

  it("is an error when enabled but not recorded anywhere", () => {
    expect(cameraState(camera({ owner: "lab", active: "", error: "connect refused" }))).toEqual({
      kind: "error",
      label: "✕ connect refused",
    });
    expect(cameraState(camera({ owner: "lab", active: "" }))).toEqual({ kind: "error", label: "✕ Not connected" });
  });
});
