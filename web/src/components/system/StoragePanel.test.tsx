import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import StoragePanel from "./StoragePanel";
import { richDetails, richOverview, richStatus } from "../../test/systemFixtures";
import { stubAntdEnvironment } from "../../test/helpers";
import { formatWhen } from "../../lib/system";
import type { SystemStatus } from "../../hooks/useSystemStatus";
import type { Overview } from "../../hooks/useSystemOverview";
import type { SystemDetails } from "../../hooks/useSystemDetails";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("StoragePanel", () => {
  it("shows the storage target, quota, disk, retention, recording days and quota-based per-camera rows", () => {
    render(<StoragePanel status={richStatus} overview={richOverview} details={richDetails} />);

    expect(screen.getByRole("heading", { name: "Storage" })).toBeInTheDocument();
    expect(screen.getAllByText("12 recordings").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("S3 storage").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("listing supported")).toBeInTheDocument();
    expect(screen.getByText("ready")).toBeInTheDocument();

    // Storage target card.
    expect(screen.getByText("Storage target")).toBeInTheDocument();
    expect(screen.getByText("Quota used")).toBeInTheDocument();
    expect(screen.getAllByText("3.0 GB of 4.0 GB").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByLabelText("Storage quota used")).toBeInTheDocument();
    expect(screen.getByLabelText("System disk used")).toBeInTheDocument();
    expect(screen.getAllByText("40.0 GB free of 100.0 GB").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("bucket is read only")).toBeInTheDocument();
    expect(screen.getByText("index lagging")).toBeInTheDocument();

    // Retention card.
    expect(screen.getByText("Recordings and retention")).toBeInTheDocument();
    expect(screen.getByText("2 days")).toBeInTheDocument();
    expect(screen.getByText("2026-12-20")).toBeInTheDocument();
    expect(screen.getByText("2026-12-21")).toBeInTheDocument();
    expect(screen.getByText("1 recording · 100.0 MB")).toBeInTheDocument();
    expect(screen.getAllByText(formatWhen("2026-12-20T10:00:00Z")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(formatWhen("2026-12-22T08:20:00Z")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(formatWhen("2026-12-22T08:21:00Z")).length).toBeGreaterThanOrEqual(1);

    // Per-camera table: shares are of the 4 GB quota total, not the archive.
    expect(screen.getByText("By camera")).toBeInTheDocument();
    const row0 = screen.getByText("cam0").closest("tr")!;
    expect(within(row0).getByText("10")).toBeInTheDocument();
    expect(within(row0).getByText("2.5 GB")).toBeInTheDocument();
    expect(within(row0).getByText("62.5%")).toBeInTheDocument();
    expect(within(row0).getByText("123.4 MB/h")).toBeInTheDocument();
    expect(within(row0).getByText("250 KB/s")).toBeInTheDocument();
    expect(within(row0).getByText(formatWhen("2026-12-20T10:00:00Z"))).toBeInTheDocument();
    expect(screen.getByLabelText("cam0 share of quota")).toBeInTheDocument();

    const row1 = screen.getByText("cam1").closest("tr")!;
    expect(within(row1).getByText("2")).toBeInTheDocument();
    expect(within(row1).getByText("500.0 MB")).toBeInTheDocument();
    expect(within(row1).getByText("12.5%")).toBeInTheDocument();
    expect(within(row1).getByText("12.5 MB/h")).toBeInTheDocument();
    expect(within(row1).getByText("100 KB/s")).toBeInTheDocument();

    // Other (quota used outside recordings) and Unused reconcile with the quota.
    const other = screen.getByText("Other").closest("tr")!;
    expect(within(other).getByText("0 KB")).toBeInTheDocument();
    expect(within(other).getByText("0.0%")).toBeInTheDocument();
    expect(within(other).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText("Other share of quota")).toBeInTheDocument();

    const unused = screen.getByText("Unused").closest("tr")!;
    expect(within(unused).getByText("1.0 GB")).toBeInTheDocument();
    expect(within(unused).getByText("25.0%")).toBeInTheDocument();
    expect(screen.getByLabelText("Unused share of quota")).toBeInTheDocument();
  });

  it("puts quota used outside recordings in Other and reconciles camera, Other and Unused with the quota", () => {
    const status: SystemStatus = {
      ...richStatus,
      archive: { ...richStatus.archive, quota_used: 3_500_000_000 },
    };
    const overview: Overview = {
      ...richOverview,
      storage: { ...richOverview.storage, used: 3_500_000_000, total: 4_000_000_000 },
    };
    render(<StoragePanel status={status} overview={overview} details={richDetails} />);

    const other = screen.getByText("Other").closest("tr")!;
    expect(within(other).getByText("500.0 MB")).toBeInTheDocument();
    expect(within(other).getByText("12.5%")).toBeInTheDocument();
    const unused = screen.getByText("Unused").closest("tr")!;
    expect(within(unused).getByText("500.0 MB")).toBeInTheDocument();
    expect(within(unused).getByText("12.5%")).toBeInTheDocument();
    // camera sums stay quota based and unaffected by Other.
    const row0 = screen.getByText("cam0").closest("tr")!;
    expect(within(row0).getByText("62.5%")).toBeInTheDocument();
  });

  it("matches backend usage_percent for live-shaped data and uses it when no archive bytes are known", () => {
    const status: SystemStatus = {
      ...richStatus,
      archive: { ...richStatus.archive, quota_total: 4_000_000_000, quota_used: 4_000_000_000 },
      cameras: [...richStatus.cameras, { name: "cam2", url: "rtsp://example/cam2", running_here: false }],
    };
    const overview: Overview = {
      ...richOverview,
      storage: { ...richOverview.storage, used: 4_000_000_000, total: 4_000_000_000 },
    };
    const details: SystemDetails = {
      ...richDetails,
      storageByCamera: {
        cam0: { usage: 2500, bandwidth: 123.4, usage_percent: 62.5 },
        cam1: { usage: 500, bandwidth: 12.5, usage_percent: 12.5 },
        cam2: { usage: 1000, bandwidth: 0, usage_percent: 40 },
      },
    };
    render(<StoragePanel status={status} overview={overview} details={details} />);
    const row0 = screen.getByText("cam0").closest("tr")!;
    expect(within(row0).getByText("62.5%")).toBeInTheDocument();
    const row2 = screen.getByText("cam2").closest("tr")!;
    expect(within(row2).getByText("40.0%")).toBeInTheDocument();
    const unused = screen.getByText("Unused").closest("tr")!;
    expect(within(unused).getByText("0.0%")).toBeInTheDocument();
    const other = screen.getByText("Other").closest("tr")!;
    expect(within(other).getByText("1.0 GB")).toBeInTheDocument();
    expect(within(other).getByText("25.0%")).toBeInTheDocument();
  });

  it("shows honest unsupported and unavailable states", () => {
    const status: SystemStatus = {
      ...richStatus,
      archive: { supported: false, ready: false, recordings: 0, bytes: 0, cameras: {} },
      cameras: [],
    };
    const overview: Overview = {
      ...richOverview,
      storage: { type: "", name: "", total: 0, used: 0, recordings: 0, bytes: 0, queued: 0, failures: 0 },
      nodes: [],
    };
    const details: SystemDetails = {
      history: [],
      recordingDays: [],
      recordingDaysError: "days down",
      storageByCameraError: "stats down",
    };
    render(<StoragePanel status={status} overview={overview} details={details} />);

    expect(screen.getByText("No storage listed")).toBeInTheDocument();
    expect(screen.getByText("Recording listing is not supported by this storage; quota and recording counts stay empty.")).toBeInTheDocument();
    expect(screen.getByText("Recording days unavailable: days down")).toBeInTheDocument();
    expect(screen.getByText("Average bandwidth unavailable")).toBeInTheDocument();
    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
    expect(screen.getByText("not reported")).toBeInTheDocument();
  });

  it("shows the extended-off notice instead of a raw error for recording days", () => {
    const details: SystemDetails = {
      history: [],
      recordingDays: [],
      statsApiAvailable: false,
      statsApiError: "Not available – extended stats API is off on this node.",
    };
    render(<StoragePanel status={richStatus} overview={richOverview} details={details} />);
    expect(screen.getByText("Not available – extended stats API is off on this node.")).toBeInTheDocument();
    expect(screen.queryByText(/404/)).not.toBeInTheDocument();
  });

  it("renders without an overview or optional details", () => {
    const status: SystemStatus = {
      ...richStatus,
      archive: { supported: true, ready: false, recordings: 0, bytes: 0 },
      cameras: [],
    };
    render(<StoragePanel status={status} details={{ history: [], recordingDays: [] }} />);
    expect(screen.getByText("Configured storage")).toBeInTheDocument();
    expect(screen.getByText("no quota reported")).toBeInTheDocument();
    expect(screen.getByText("No recording days reported yet.")).toBeInTheDocument();
    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
  });
});
