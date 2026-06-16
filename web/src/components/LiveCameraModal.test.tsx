import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import LiveCameraModal from "./LiveCameraModal";
import type { LiveCamera } from "../lib/live";
import { blobResponse, FakeWebSocket, stubDownloads, stubFullscreen } from "../test/live";
import { stubAntdEnvironment, stubFetch } from "../test/helpers";

const hereCamera: LiveCamera = {
  name: "front",
  running_here: true,
  runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 },
  buffer: { segments: 3, memory_bytes: 4 * 1024 * 1024, pending_bytes: 512 * 1024, pending_count: 2 },
  overview: {
    name: "front",
    owner: "lab",
    active: "lab",
    rate: 250000,
    motion: true,
    fps: 24,
    upload: true,
    on: true,
    memory_bytes: 4 * 1024 * 1024,
    pending_bytes: 512 * 1024,
    pending_segments: 2,
  },
};

const offlineCamera: LiveCamera = {
  name: "garage",
  owner: "nvr-b",
  running_here: false,
  overview: {
    name: "garage",
    owner: "nvr-b",
    active: "nvr-b",
    rate: 120000,
    motion: false,
    fps: 0,
    upload: true,
    on: true,
    memory_bytes: 0,
    pending_bytes: 0,
    pending_segments: 0,
  },
};

beforeEach(() => {
  stubAntdEnvironment();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
  delete (HTMLElement.prototype as unknown as { requestFullscreen?: unknown }).requestFullscreen;
  delete (document as unknown as { exitFullscreen?: unknown }).exitFullscreen;
});

describe("LiveCameraModal", () => {
  it("shows the camera's details and drives its player controls", async () => {
    const fetchMock = stubFetch(() => blobResponse());
    stubDownloads();
    const onClose = vi.fn();
    const onNotify = vi.fn();
    render(<LiveCameraModal camera={hereCamera} onClose={onClose} onNotify={onNotify} />);

    const dialog = screen.getByRole("dialog");
    const modal = within(dialog);
    expect(modal.getByText("Runtime state")).toBeInTheDocument();
    expect(modal.getByText("Camera rate")).toBeInTheDocument();
    expect(modal.getByText("250 KB/s")).toBeInTheDocument();
    expect(modal.getByText("24.0")).toBeInTheDocument();
    expect(modal.getByText("rtsp")).toBeInTheDocument();
    expect(modal.getByText("1 restart")).toBeInTheDocument();
    expect(modal.getByText("4.2 MB")).toBeInTheDocument();
    expect(modal.getByText("524 KB · 2 segments")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);

    fireEvent.click(modal.getByRole("button", { name: "Pause" }));
    expect(modal.getByText("Stream paused")).toBeInTheDocument();
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    fireEvent.click(modal.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);

    fireEvent.click(modal.getByRole("button", { name: "Reload stream" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    expect(FakeWebSocket.instances[1].closed).toBe(true);

    fireEvent.click(modal.getByRole("button", { name: "Muted" }));
    expect(modal.getByRole("button", { name: "Sound on" })).toBeInTheDocument();

    fireEvent.click(modal.getByRole("button", { name: "Snapshot" }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith("success", expect.stringMatching(/^Snapshot saved: front-/)));
    expect(fetchMock).toHaveBeenCalledWith("/api/cameras/front/latest.jpg");

    fireEvent.click(modal.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("toggles fullscreen with the button and the f key", async () => {
    const fs = stubFullscreen();
    render(<LiveCameraModal camera={hereCamera} onClose={() => {}} onNotify={() => {}} />);
    const modal = within(screen.getByRole("dialog"));

    fireEvent.click(modal.getByRole("button", { name: "Fullscreen" }));
    await waitFor(() => expect(modal.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument());
    expect(fs.request).toHaveBeenCalledTimes(1);

    fireEvent.click(modal.getByRole("button", { name: "Exit fullscreen" }));
    await waitFor(() => expect(modal.getByRole("button", { name: "Fullscreen" })).toBeInTheDocument());
    expect(fs.exit).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "f" });
    await waitFor(() => expect(fs.request).toHaveBeenCalledTimes(2));
  });

  it("shows an offline camera without stream controls", async () => {
    render(<LiveCameraModal camera={offlineCamera} onClose={() => {}} onNotify={() => {}} />);
    const modal = within(screen.getByRole("dialog"));

    expect(modal.getByText("on nvr-b")).toBeInTheDocument();
    expect(modal.getByText("Recorded by nvr-b")).toBeInTheDocument();
    expect(modal.getByText("not running here")).toBeInTheDocument();
    expect(modal.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(modal.queryByRole("button", { name: "Fullscreen" })).toBeNull();
    expect(modal.getByRole("button", { name: "Snapshot" })).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("shows a runtime error and retries the stream", async () => {
    const failing: LiveCamera = {
      ...hereCamera,
      runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" },
    };
    const { rerender } = render(<LiveCameraModal camera={failing} onClose={() => {}} onNotify={() => {}} />);
    const modal = within(screen.getByRole("dialog"));

    expect(await modal.findByText("connection refused")).toBeInTheDocument();
    fireEvent.click(modal.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    const recovered: LiveCamera = {
      ...hereCamera,
      runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1, last_error: "old error" },
    };
    rerender(<LiveCameraModal camera={recovered} onClose={() => {}} onNotify={() => {}} />);
    expect(modal.getByText("Last stream error")).toBeInTheDocument();
    expect(modal.getByText("old error")).toBeInTheDocument();
  });
});
