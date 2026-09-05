import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import CamerasPanel from "./CamerasPanel";
import { richHistory, richOverview, richStatus, richStorageByCamera, stubViewportWidth } from "../../test/systemFixtures";
import { stubAntdEnvironment } from "../../test/helpers";
import type { CameraStatus } from "../../hooks/useSystemStatus";
import type { Overview, OverviewCamera } from "../../hooks/useSystemOverview";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const cameras = richStatus.cameras;

const overviewCam = (over: Partial<OverviewCamera>): OverviewCamera => ({
  name: "cam",
  rate: 100_000,
  motion: false,
  fps: 20,
  upload: true,
  on: true,
  memory_bytes: 0,
  pending_bytes: 0,
  pending_segments: 0,
  ...over,
});

describe("CamerasPanel", () => {
  it("shows an honest empty state", () => {
    render(<CamerasPanel cameras={[]} onToggle={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Cameras" })).toBeInTheDocument();
    expect(screen.getByText("0 cameras")).toBeInTheDocument();
    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
  });

  it("renders mobile camera cards with recorder, state, motion, buffer, failures and errors", () => {
    render(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        archive={richStatus.archive.cameras}
        storage={richStorageByCamera}
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Cameras" })).toBeInTheDocument();
    expect(screen.getByText("1 streaming here")).toBeInTheDocument();
    expect(screen.getByText("1 elsewhere")).toBeInTheDocument();
    expect(screen.getByText("cam0")).toBeInTheDocument();
    // cam1 records on the node that reports it active (edge), while its
    // assigned owner is edge-2, so it is moving there.
    expect(screen.getByText("on edge")).toBeInTheDocument();
    expect(screen.getByText("Moving to edge-2")).toBeInTheDocument();
    expect(screen.getByText("Recording")).toBeInTheDocument();
    expect(screen.getByText("25.0 fps")).toBeInTheDocument();
    expect(screen.getByText("motion")).toBeInTheDocument();
    expect(screen.getByText("quiet")).toBeInTheDocument();
    expect(screen.getByText("250.0 MB · 5 segments")).toBeInTheDocument();
    expect(screen.getByText("1.2 MB · 1 segment")).toBeInTheDocument();
    expect(screen.getByText("late frames")).toBeInTheDocument();
    expect(screen.getByText("camera reconnecting")).toBeInTheDocument();
    expect(screen.getByText("2 restarts")).toBeInTheDocument();
    // Upload queue failures and last_error are visible without expanding.
    expect(screen.getByText("2 failures")).toBeInTheDocument();
    expect(screen.getByText("s3 timeout")).toBeInTheDocument();
    expect(screen.getAllByText("Upload failures").length).toBe(2);
  });

  it("shows Off and Not connected states on cards regardless of owner", () => {
    const offCamera: CameraStatus = { name: "offcam", url: "rtsp://example/off", owner: "edge-2", running_here: false };
    const badCamera: CameraStatus = { name: "badcam", url: "rtsp://example/bad", owner: "edge-2", running_here: false };
    const overview: Overview = {
      ...richOverview,
      cameras: [
        overviewCam({ name: "offcam", owner: "edge-2", active: "edge", on: false }),
        overviewCam({ name: "badcam", owner: "edge-2", active: "", on: true, error: "no signal" }),
      ],
    };
    render(<CamerasPanel cameras={[offCamera, badCamera]} overview={overview} onToggle={vi.fn()} />);
    expect(screen.getAllByText("Off").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Not connected: no signal")).toBeInTheDocument();
    // offcam records on the active node; badcam has no active node, so its
    // assigned owner is the recorded-by fallback.
    expect(screen.getAllByText("on edge").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("on edge-2").length).toBe(1);
  });

  it("toggles camera details from a mobile card and shows the detail boxes", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        archive={richStatus.archive.cameras}
        storage={richStorageByCamera}
        onToggle={onToggle}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show details for cam0" }));
    expect(onToggle).toHaveBeenCalledWith("cam0");

    rerender(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        archive={richStatus.archive.cameras}
        storage={richStorageByCamera}
        history={richHistory}
        expanded="cam0"
        onToggle={onToggle}
      />,
    );
    expect(screen.getByText("Memory buffer")).toBeInTheDocument();
    expect(screen.getByText("Upload queue")).toBeInTheDocument();
    expect(screen.getByText("Hot window")).toBeInTheDocument();
    expect(screen.getByText("2m0s")).toBeInTheDocument();
    expect(screen.getAllByText("s3 timeout").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("123.4 MB/h")).toBeInTheDocument();
    expect(screen.getByText("83.3%")).toBeInTheDocument();
    expect(screen.getByText("Assigned owner")).toBeInTheDocument();
    expect(screen.getByText("Active on")).toBeInTheDocument();
    expect(screen.getAllByText("alpha").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Camera state")).toBeInTheDocument();
    // Per-camera FPS history graphs come from /api/stats/history.
    expect(screen.getByRole("img", { name: "Camera FPS history" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Motion FPS history" })).toBeInTheDocument();
    expect(screen.getByText("min 24.0 fps · max 25.0 fps · latest 24.0 fps")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide details for cam0" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide details for cam0" }));
    expect(onToggle).toHaveBeenLastCalledWith("cam0");
  });

  it("renders a table on wide screens with columns, rows, failures and expandable detail", () => {
    stubViewportWidth(1440);
    const onToggle = vi.fn();
    const { rerender } = render(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        archive={richStatus.archive.cameras}
        storage={richStorageByCamera}
        onToggle={onToggle}
      />,
    );
    for (const title of ["Camera", "Recording", "State", "FPS", "Motion", "In memory", "Waiting to upload", "Error"]) {
      expect(screen.getByRole("columnheader", { name: title })).toBeInTheDocument();
    }
    expect(screen.getByText("rtsp://192.0.2.10/cam0")).toBeInTheDocument();
    expect(screen.getByText("here")).toBeInTheDocument();
    expect(screen.getByText("on edge")).toBeInTheDocument();
    expect(screen.queryByText("on edge-2")).not.toBeInTheDocument();
    expect(screen.getByText("Moving to edge-2")).toBeInTheDocument();
    expect(screen.getAllByText("Recording").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("streaming")).toBeInTheDocument();
    expect(screen.getByText("not running here")).toBeInTheDocument();
    expect(screen.getByText("late frames")).toBeInTheDocument();
    expect(screen.getByText("late frames")).toHaveAttribute("title", "late frames");
    expect(screen.getByText("camera reconnecting")).toBeInTheDocument();
    // Queue failures and last_error show in the table columns without expanding.
    expect(screen.getByText("2 failures")).toBeInTheDocument();
    expect(screen.getByText("s3 timeout")).toBeInTheDocument();
    expect(screen.getByText("1 file ready · 1 sending · 1 file staged")).toBeInTheDocument();
    expect(screen.getByText("none")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show details for cam0" }));
    expect(onToggle).toHaveBeenCalledWith("cam0");

    rerender(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        archive={richStatus.archive.cameras}
        storage={richStorageByCamera}
        expanded="cam0"
        onToggle={onToggle}
      />,
    );
    expect(screen.getByText("Memory buffer")).toBeInTheDocument();
    expect(screen.getByText("Upload queue")).toBeInTheDocument();
    expect(screen.getByText("FPS history")).toBeInTheDocument();
    expect(screen.getByText("No server stats history yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide details for cam0" })).toBeInTheDocument();
  });

  it("shows quota-based share in the camera detail when a quota total is known", () => {
    stubViewportWidth(1440);
    render(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        archive={richStatus.archive.cameras}
        storage={richStorageByCamera}
        quotaTotal={4_000_000_000}
        expanded="cam0"
        onToggle={vi.fn()}
      />,
    );
    const detail = screen.getByText("Share of quota").closest(".sys-kv")!;
    expect(within(detail as HTMLElement).getByText("62.5%")).toBeInTheDocument();
  });

  it("shows per-camera FPS history only for the expanded camera", () => {
    stubViewportWidth(1440);
    render(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        archive={richStatus.archive.cameras}
        history={richHistory}
        expanded="cam1"
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByRole("img", { name: "Camera FPS history" })).toBeInTheDocument();
    expect(screen.getAllByText("min 0.0 fps · max 0.0 fps · latest 0.0 fps")).toHaveLength(2);
    expect(screen.queryByText(/25\.0 fps/)).not.toBeInTheDocument();
  });

  it("shows the history note honestly when history is unavailable", () => {
    stubViewportWidth(1440);
    render(
      <CamerasPanel
        cameras={cameras}
        overview={richOverview}
        history={[]}
        historyNote="Not available – extended stats API is off on this node."
        expanded="cam0"
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByText("Not available – extended stats API is off on this node.")).toBeInTheDocument();
  });

  it("falls back to another device when no owner is reported", () => {
    const unknown: CameraStatus = { name: "cam9", url: "rtsp://example/9", running_here: false };
    render(<CamerasPanel cameras={[unknown]} onToggle={vi.fn()} />);
    expect(screen.getByText("on another device")).toBeInTheDocument();
    expect(screen.getByText("not running here")).toBeInTheDocument();
  });

  it("ellipsizes long camera URLs with the full value in title", () => {
    stubViewportWidth(1440);
    const longUrl = `rtsp://192.0.2.10/${"very-long-path-segment/".repeat(6)}cam0`;
    const longCamera: CameraStatus = { name: "longcam", url: longUrl, running_here: false };
    render(<CamerasPanel cameras={[longCamera]} onToggle={vi.fn()} />);
    const url = screen.getByText(longUrl);
    expect(url).toHaveClass("sys-obj-key");
    expect(url).toHaveAttribute("title", longUrl);
  });
});
