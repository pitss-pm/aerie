import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import LiveCameraCard from "./LiveCameraCard";
import type { LiveCamera } from "../lib/live";
import { blobResponse, FakeWebSocket, stubDownloads } from "../test/live";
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
});

describe("LiveCameraCard", () => {
  it("shows runtime figures and drives pause, resume, reload, mute, snapshot and expand", async () => {
    const fetchMock = stubFetch(() => blobResponse());
    stubDownloads();
    const onExpand = vi.fn();
    const onNotify = vi.fn();
    render(<LiveCameraCard camera={hereCamera} onExpand={onExpand} onNotify={onNotify} />);

    expect(screen.getByText("front")).toBeInTheDocument();
    expect(screen.getByText("here")).toBeInTheDocument();
    expect(screen.getByText("streaming")).toBeInTheDocument();
    expect(screen.getByText("24.0 fps")).toBeInTheDocument();
    expect(screen.getByText("250 KB/s")).toBeInTheDocument();
    expect(screen.getByText("motion")).toBeInTheDocument();
    expect(screen.getByText("CONNECTING")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Snapshot front" }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith("success", expect.stringMatching(/^Snapshot saved: front-/)));
    expect(fetchMock).toHaveBeenCalledWith("/api/cameras/front/latest.jpg");

    fireEvent.click(screen.getByRole("button", { name: "Expand front" }));
    expect(onExpand).toHaveBeenCalledWith("front");

    fireEvent.click(screen.getByRole("button", { name: "Unmute front" }));
    expect(screen.getByRole("button", { name: "Mute front" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pause front" }));
    expect(screen.getByText("Stream paused")).toBeInTheDocument();
    expect(screen.getByText("PAUSED")).toBeInTheDocument();
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Resume front" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Reload front stream" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    expect(FakeWebSocket.instances[1].closed).toBe(true);
    expect(FakeWebSocket.instances[2].closed).toBe(false);
  });

  it("pauses its stream while the camera is expanded", async () => {
    stubFetch(() => blobResponse());
    const { rerender } = render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    const first = FakeWebSocket.instances[0];

    rerender(<LiveCameraCard camera={hereCamera} expanded onExpand={() => {}} onNotify={() => {}} />);
    expect(first.closed).toBe(true);
    expect(await screen.findByText("Stream paused")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);

    rerender(<LiveCameraCard camera={hereCamera} expanded={false} onExpand={() => {}} onNotify={() => {}} />);
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);
  });

  it("shows a player error and retries", async () => {
    render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    const ws = FakeWebSocket.instances[0];

    ws.onmessage?.({ data: JSON.stringify({ type: "error", value: "no video yet" }) } as MessageEvent);
    expect(await screen.findByText("no video yet")).toBeInTheDocument();
    expect(screen.getByText("ERROR")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[0].closed).toBe(true);
  });

  it("shows a camera recorded elsewhere and lets its snapshot be downloaded", async () => {
    const fetchMock = stubFetch(() => blobResponse());
    stubDownloads();
    const onNotify = vi.fn();
    render(<LiveCameraCard camera={offlineCamera} onExpand={() => {}} onNotify={onNotify} />);

    expect(screen.getByText("on nvr-b")).toBeInTheDocument();
    expect(screen.getByText("Recorded by nvr-b")).toBeInTheDocument();
    expect(screen.getByText("active on nvr-b")).toBeInTheDocument();
    expect(screen.getByText("120 KB/s")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Snapshot garage" }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith("success", expect.stringMatching(/^Snapshot saved: garage-/)));
    expect(fetchMock).toHaveBeenCalledWith("/api/cameras/garage/latest.jpg");
  });

  it("reports snapshot failures through onNotify", async () => {
    stubFetch(() => ({ status: 404, ok: false, statusText: "Not Found" }) as unknown as Response);
    const onNotify = vi.fn();
    render(<LiveCameraCard camera={offlineCamera} onExpand={() => {}} onNotify={onNotify} />);

    fireEvent.click(screen.getByRole("button", { name: "Snapshot garage" }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith("error", "This camera has no picture on this node"));
  });
});
