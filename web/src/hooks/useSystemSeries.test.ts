import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { buildSample, useSystemSeries } from "./useSystemSeries";
import { richOverview, richStatus } from "../test/systemFixtures";
import type { SystemStatus } from "./useSystemStatus";

afterEach(() => {
  cleanup();
});

describe("buildSample", () => {
  it("copies the figures of a poll and turns unknown sentinels into null", () => {
    const sample = buildSample(richStatus, richOverview, 1234);
    expect(sample).toEqual({
      at: 1234,
      memPercent: 20,
      memUsed: 200_000_000,
      bufferUsed: 250_000_000,
      cpu: 12,
      own: 1.5,
      uploadRate: 150_000,
      netIn: 250_000,
      netOut: 120_000,
      diskRead: 1_000_000,
      diskWrite: 500_000,
      fps: 25,
      pendingBytes: 1_200_000,
    });
  });

  it("handles a standalone node without cameras and with unmeasured rates", () => {
    const status: SystemStatus = { ...richStatus, cameras: [], mesh: undefined };
    const overview = {
      ...richOverview,
      mesh: false,
      nodes: [
        {
          id: "lab",
          self: true,
          up: 10,
          seen: 0,
          weight: 1,
          platform: "darwin",
          load: { cpu: -1, own: 0.4, upload: -1, net_in: -1, net_out: -1, disk_read: -1, disk_write: -1 },
        },
      ],
    };
    const sample = buildSample(status, overview, 99);
    expect(sample.cpu).toBeNull();
    expect(sample.own).toBe(0.4);
    expect(sample.uploadRate).toBeNull();
    expect(sample.netIn).toBeNull();
    expect(sample.diskWrite).toBeNull();
    expect(sample.fps).toBeNull();
    expect(sample.pendingBytes).toBeNull();
  });
});

describe("useSystemSeries", () => {
  it("adds one sample per new status poll and keeps at most max samples", () => {
    const { result, rerender } = renderHook(
      ({ status, overview }) => useSystemSeries(status, overview, 2),
      { initialProps: { status: richStatus as SystemStatus | undefined, overview: richOverview } },
    );
    expect(result.current).toHaveLength(1);
    expect(result.current[0].memPercent).toBe(20);

    // A new overview object with the same status does not add a sample.
    rerender({ status: richStatus, overview: { ...richOverview } });
    expect(result.current).toHaveLength(1);

    rerender({ status: { ...richStatus }, overview: richOverview });
    expect(result.current).toHaveLength(2);

    rerender({ status: { ...richStatus }, overview: richOverview });
    expect(result.current).toHaveLength(2);
    expect(result.current[0]).not.toBe(result.current[1]);
  });

  it("waits without samples while the status is missing", () => {
    const { result, rerender } = renderHook(
      ({ status }: { status?: SystemStatus }) => useSystemSeries(status, richOverview),
      { initialProps: { status: undefined as SystemStatus | undefined } },
    );
    expect(result.current).toEqual([]);
    rerender({ status: richStatus });
    expect(result.current).toHaveLength(1);
  });
});
