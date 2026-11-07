import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { buildSample, useSystemSeries } from "./useSystemSeries";
import { richOverview, richStatus } from "../test/systemFixtures";
import type { SystemStatus } from "./useSystemStatus";
import type { Overview } from "./useSystemOverview";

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
      netWhole: true,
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
      cameras: [],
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
    expect(sample.netOut).toBeNull();
    expect(sample.netWhole).toBe(false);
    expect(sample.diskWrite).toBeNull();
    expect(sample.fps).toBeNull();
    expect(sample.pendingBytes).toBeNull();
  });

  it("falls back to this node's own camera and upload rates when machine network counters are unknown", () => {
    const status: SystemStatus = { ...richStatus, mesh: undefined };
    const overview: Overview = {
      ...richOverview,
      mesh: false,
      nodes: [
        {
          ...richOverview.nodes[0],
          platform: "darwin",
          load: {
            cores: 10,
            cpu: -1,
            own: 0.4,
            upload: 150_000,
            net_in: -1,
            net_out: -1,
            disk_read: -1,
            disk_write: -1,
            cameras: { cam0: 250_000 },
          },
        },
        {
          ...richOverview.nodes[1],
          load: {
            cores: 4,
            cpu: 40,
            own: 5,
            upload: 80_000,
            net_in: -1,
            net_out: -1,
            cameras: { cam1: 100_000 },
          },
        },
      ],
      cameras: [
        { ...richOverview.cameras[0], rate: 250_000 },
        { ...richOverview.cameras[1], rate: 100_000 },
      ],
    };
    const sample = buildSample(status, overview, 50);
    expect(sample.cpu).toBeNull();
    expect(sample.own).toBe(0.4);
    expect(sample.netWhole).toBe(false);
    // Only cam0 streams on this node; cam1's 100 KB/s runs on another member.
    expect(sample.netIn).toBe(250_000);
    expect(sample.netOut).toBe(150_000);
  });

  it("shows no fallback network input when this node streams no cameras", () => {
    const overview = {
      ...richOverview,
      nodes: [
        {
          ...richOverview.nodes[0],
          load: {
            cores: 4,
            cpu: -1,
            own: 0.4,
            upload: 150_000,
            net_in: -1,
            net_out: -1,
          },
        },
      ],
      cameras: [{ ...richOverview.cameras[1], rate: 100_000 }],
    };
    const sample = buildSample(richStatus, overview, 50);
    expect(sample.netWhole).toBe(false);
    expect(sample.netIn).toBeNull();
    expect(sample.netOut).toBe(150_000);
  });

  it("uses overview camera rates only when the self load snapshot is absent", () => {
    const overview = {
      ...richOverview,
      nodes: [{ ...richOverview.nodes[0], load: undefined }],
    };
    const sample = buildSample(richStatus, overview, 50);
    expect(sample.netIn).toBe(350_000);
    expect(sample.netOut).toBeNull();
  });

  it("has no load figures when the overview is missing", () => {
    const sample = buildSample(richStatus, undefined, 7);
    expect(sample.memPercent).toBe(20);
    expect(sample.fps).toBe(25);
    expect(sample.cpu).toBeNull();
    expect(sample.own).toBeNull();
    expect(sample.uploadRate).toBeNull();
    expect(sample.netIn).toBeNull();
    expect(sample.netOut).toBeNull();
    expect(sample.netWhole).toBe(false);
    expect(sample.diskRead).toBeNull();
    expect(sample.diskWrite).toBeNull();
  });
});

describe("useSystemSeries", () => {
  it("adds one sample per new status poll and keeps at most max samples", () => {
    const { result, rerender } = renderHook(
      ({ status, overview }: { status: SystemStatus | undefined; overview?: typeof richOverview }) =>
        useSystemSeries(status, overview, 2),
      { initialProps: { status: richStatus as SystemStatus | undefined, overview: richOverview as typeof richOverview | undefined } },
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

  it("fills in the first sample's load figures when the overview arrives after status", () => {
    const { result, rerender } = renderHook(
      ({ status, overview }: { status?: SystemStatus; overview?: typeof richOverview }) => useSystemSeries(status, overview),
      { initialProps: { status: richStatus as SystemStatus | undefined, overview: undefined as typeof richOverview | undefined } },
    );
    expect(result.current).toHaveLength(1);
    expect(result.current[0].cpu).toBeNull();
    expect(result.current[0].memPercent).toBe(20);

    rerender({ status: richStatus, overview: richOverview });
    expect(result.current).toHaveLength(1);
    expect(result.current[0].cpu).toBe(12);
    expect(result.current[0].netIn).toBe(250_000);
  });

  it("does not repeat stale overview load figures while the overview is failing", () => {
    const { result, rerender } = renderHook(
      ({ status, overview, overviewError }: { status: SystemStatus; overview?: typeof richOverview; overviewError?: string }) =>
        useSystemSeries(status, overview, 60, overviewError),
      { initialProps: { status: richStatus, overview: richOverview as typeof richOverview | undefined, overviewError: undefined as string | undefined } },
    );
    expect(result.current[0]).toMatchObject({ cpu: 12, netIn: 250_000, netWhole: true });

    // The poller keeps the last overview while erroring; the new status
    // sample must not reuse its load figures.
    rerender({ status: { ...richStatus }, overview: richOverview, overviewError: "overview broken" });
    expect(result.current).toHaveLength(2);
    expect(result.current[1]).toMatchObject({
      cpu: null,
      own: null,
      uploadRate: null,
      netIn: null,
      netOut: null,
      netWhole: false,
      diskRead: null,
      diskWrite: null,
      memPercent: 20,
      fps: 25,
    });
  });
});
