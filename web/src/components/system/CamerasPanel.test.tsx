import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import CamerasPanel from "./CamerasPanel";
import { richOverview, richStatus, richStorageByCamera, stubViewportWidth } from "../../test/systemFixtures";
import { stubAntdEnvironment } from "../../test/helpers";
import type { CameraStatus } from "../../hooks/useSystemStatus";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const cameras = richStatus.cameras;

describe("CamerasPanel", () => {
  it("shows an honest empty state", () => {
    render(<CamerasPanel cameras={[]} onToggle={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Cameras" })).toBeInTheDocument();
    expect(screen.getByText("0 cameras")).toBeInTheDocument();
    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
  });

  it("renders mobile camera cards with state, motion, buffer and errors", () => {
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
    expect(screen.getByText("on edge-2")).toBeInTheDocument();
    expect(screen.getByText("25.0 fps")).toBeInTheDocument();
    expect(screen.getByText("motion")).toBeInTheDocument();
    expect(screen.getByText("quiet")).toBeInTheDocument();
    expect(screen.getByText("250.0 MB · 5 segments")).toBeInTheDocument();
    expect(screen.getByText("1.2 MB · 1 segment")).toBeInTheDocument();
    expect(screen.getByText("late frames")).toBeInTheDocument();
    expect(screen.getByText("camera reconnecting")).toBeInTheDocument();
    expect(screen.getByText("2 restarts")).toBeInTheDocument();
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
        expanded="cam0"
        onToggle={onToggle}
      />,
    );
    expect(screen.getByText("Memory buffer")).toBeInTheDocument();
    expect(screen.getByText("Upload queue")).toBeInTheDocument();
    expect(screen.getByText("Hot window")).toBeInTheDocument();
    expect(screen.getByText("2m0s")).toBeInTheDocument();
    expect(screen.getByText("s3 timeout")).toBeInTheDocument();
    expect(screen.getByText("123.4 MB/h")).toBeInTheDocument();
    expect(screen.getByText("83.3%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide details for cam0" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide details for cam0" }));
    expect(onToggle).toHaveBeenLastCalledWith("cam0");
  });

  it("renders a table on wide screens with columns, rows and expandable detail", () => {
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
    expect(screen.getByText("on edge-2")).toBeInTheDocument();
    expect(screen.getByText("streaming")).toBeInTheDocument();
    expect(screen.getByText("not running here")).toBeInTheDocument();
    expect(screen.getByText("late frames")).toBeInTheDocument();
    expect(screen.getByText("late frames")).toHaveAttribute("title", "late frames");
    expect(screen.getByText("camera reconnecting")).toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "Hide details for cam0" })).toBeInTheDocument();
  });

  it("falls back to another device when no owner is reported", () => {
    const unknown: CameraStatus = { name: "cam9", url: "rtsp://example/9", running_here: false };
    render(<CamerasPanel cameras={[unknown]} onToggle={vi.fn()} />);
    expect(screen.getByText("on another device")).toBeInTheDocument();
    expect(screen.getByText("not running here")).toBeInTheDocument();
  });
});
