import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import LiveCameraModal from "./LiveCameraModal";
import { clearAudioCache, type LiveCamera } from "../lib/live";
import { blobResponse, FakeWebSocket, stubDownloads, stubFullscreen } from "../test/live";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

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

const disabledCamera: LiveCamera = {
  name: "garden",
  running_here: false,
  overview: {
    name: "garden",
    owner: "lab",
    active: "",
    rate: 0,
    motion: false,
    fps: 0,
    upload: false,
    on: false,
    memory_bytes: 0,
    pending_bytes: 0,
    pending_segments: 0,
  },
};

const unassignedCamera: LiveCamera = { name: "attic", running_here: false };

function stubModalFetch(extra?: (url: string) => Response | undefined) {
  return stubFetch((url) => {
    const custom = extra?.(url);
    if (custom) return custom;
    if (url.startsWith("/api/go2rtc/streams/")) {
      return jsonResponse({ producers: [{ medias: ["video, recvonly"] }], consumers: [] });
    }
    if (url.includes("latest.jpg")) return blobResponse();
    return jsonResponse({}, 404, "Not Found");
  });
}

function renderModal(camera: LiveCamera, onClose = vi.fn()) {
  const utils = render(
    <MemoryRouter initialEntries={["/"]}>
      <LiveCameraModal camera={camera} onClose={onClose} />
    </MemoryRouter>,
  );
  const dialog = screen.getByRole("dialog");
  return { ...utils, dialog, modal: within(dialog), onClose };
}

beforeEach(() => {
  stubAntdEnvironment();
  clearAudioCache();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  class FakeMediaSource {
    static isTypeSupported() {
      return true;
    }
    addEventListener() {}
  }
  vi.stubGlobal("MediaSource", FakeMediaSource);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearAudioCache();
  delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
  delete (HTMLElement.prototype as unknown as { requestFullscreen?: unknown }).requestFullscreen;
  delete (document as unknown as { exitFullscreen?: unknown }).exitFullscreen;
  delete (document as unknown as { pictureInPictureEnabled?: unknown }).pictureInPictureEnabled;
  delete (document as unknown as { pictureInPictureElement?: unknown }).pictureInPictureElement;
  delete (document as unknown as { exitPictureInPicture?: unknown }).exitPictureInPicture;
  delete (HTMLVideoElement.prototype as unknown as { requestPictureInPicture?: unknown }).requestPictureInPicture;
  delete (window.screen as unknown as { orientation?: unknown }).orientation;
});

describe("LiveCameraModal", () => {
  it("shows the camera's details and drives its player controls", async () => {
    stubFullscreen();
    const fetchMock = stubModalFetch();
    stubDownloads();
    const onClose = vi.fn();
    const { modal } = renderModal(hereCamera, onClose);

    expect(modal.getByText("Front")).toBeInTheDocument();
    expect(modal.getByText("Runtime state")).toBeInTheDocument();
    expect(modal.getByText("Camera rate")).toBeInTheDocument();
    expect(modal.getByText("250 KB/s")).toBeInTheDocument();
    expect(modal.getByText("24.0")).toBeInTheDocument();
    expect(modal.getByText("rtsp")).toBeInTheDocument();
    expect(modal.getByText("1 restart")).toBeInTheDocument();
    expect(modal.getByText("4.2 MB")).toBeInTheDocument();
    expect(modal.getByText("524 KB · 2 segments")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(modal.queryByRole("button", { name: /Unmute|Mute/ })).toBeNull();
    expect(modal.queryByText("Streams play muted by default")).toBeNull();

    fireEvent.click(modal.getByRole("button", { name: "Pause" }));
    expect(modal.getByText("Stream paused")).toBeInTheDocument();
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    fireEvent.click(modal.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);

    fireEvent.click(modal.getByRole("button", { name: "Reload stream" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    expect(FakeWebSocket.instances[1].closed).toBe(true);

    fireEvent.click(modal.getByRole("button", { name: "Snapshot" }));
    expect(await screen.findByText(/Snapshot saved: front-\d{8}-\d{6}\.jpg/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/cameras/front/latest.jpg");

    fireEvent.click(modal.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("shows audio controls only when the stream advertises audio", async () => {
    stubModalFetch((url) =>
      url === "/api/go2rtc/streams/front"
        ? jsonResponse({ producers: [{ medias: ["video, recvonly", "audio, recvonly"] }], consumers: [] })
        : undefined,
    );
    const { modal } = renderModal(hereCamera);
    const unmute = await modal.findByRole("button", { name: "Unmute audio" });
    fireEvent.click(unmute);
    expect(modal.getByRole("button", { name: "Mute audio" })).toBeInTheDocument();
  });

  it("toggles fullscreen with the button and the f key", async () => {
    const fs = stubFullscreen();
    stubModalFetch();
    const { modal } = renderModal(hereCamera);

    fireEvent.click(modal.getByRole("button", { name: "Fullscreen" }));
    await waitFor(() => expect(modal.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument());
    expect(fs.request).toHaveBeenCalledTimes(1);

    fireEvent.click(modal.getByRole("button", { name: "Exit fullscreen" }));
    await waitFor(() => expect(modal.getByRole("button", { name: "Fullscreen" })).toBeInTheDocument());
    expect(fs.exit).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "f" });
    await waitFor(() => expect(fs.request).toHaveBeenCalledTimes(2));
  });

  it("Escape leaves fullscreen first and does not close the dialog", async () => {
    const fs = stubFullscreen();
    stubModalFetch();
    const { modal, onClose } = renderModal(hereCamera);

    fireEvent.click(modal.getByRole("button", { name: "Fullscreen" }));
    await waitFor(() => expect(modal.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument());

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(fs.exit).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();

    await waitFor(() => expect(modal.getByRole("button", { name: "Fullscreen" })).toBeInTheDocument());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("shows a snapshot toast inside the fullscreen stage", async () => {
    stubFullscreen();
    stubModalFetch();
    stubDownloads();
    const { modal } = renderModal(hereCamera);

    fireEvent.click(modal.getByRole("button", { name: "Fullscreen" }));
    await waitFor(() => expect(modal.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument());
    fireEvent.click(modal.getByRole("button", { name: "Snapshot" }));

    const toast = await screen.findByText(/Snapshot saved: front-/);
    const stage = document.querySelector(".live-expand-stage");
    expect(stage).not.toBeNull();
    expect(stage!.contains(toast)).toBe(true);
  });

  it("locks the orientation while fullscreen and unlocks on exit", async () => {
    stubFullscreen();
    stubModalFetch();
    const lock = vi.fn(() => Promise.resolve());
    const unlock = vi.fn();
    Object.defineProperty(window.screen, "orientation", { configurable: true, value: { lock, unlock } });
    const { modal } = renderModal(hereCamera);

    fireEvent.click(modal.getByRole("button", { name: "Fullscreen" }));
    await waitFor(() => expect(lock).toHaveBeenCalledWith("landscape"));
    fireEvent.click(modal.getByRole("button", { name: "Exit fullscreen" }));
    await waitFor(() => expect(unlock).toHaveBeenCalled());
  });

  it("offers PiP only when the browser supports it", async () => {
    stubModalFetch();
    const unsupported = renderModal(hereCamera);
    expect(unsupported.modal.queryByRole("button", { name: "Picture in picture" })).toBeNull();
    cleanup();

    clearAudioCache();
    FakeWebSocket.instances = [];
    let pipElement: Element | null = null;
    const request = vi.fn(function (this: HTMLVideoElement) {
      pipElement = this;
      return Promise.resolve({});
    });
    const exit = vi.fn(() => {
      pipElement = null;
      return Promise.resolve();
    });
    Object.defineProperty(document, "pictureInPictureEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "pictureInPictureElement", { configurable: true, get: () => pipElement });
    Object.defineProperty(document, "exitPictureInPicture", { configurable: true, value: exit });
    Object.defineProperty(HTMLVideoElement.prototype, "requestPictureInPicture", { configurable: true, writable: true, value: request });

    const { modal } = renderModal(hereCamera);
    fireEvent.click(modal.getByRole("button", { name: "Picture in picture" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(modal.getByRole("button", { name: "Exit picture in picture" })).toBeInTheDocument());

    fireEvent.click(modal.getByRole("button", { name: "Exit picture in picture" }));
    await waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(modal.getByRole("button", { name: "Picture in picture" })).toBeInTheDocument());
  });

  it("links to Events for the raw camera name", () => {
    stubModalFetch();
    const camera = { ...hereCamera, name: "front_yard" };
    const { modal } = renderModal(camera);
    const link = modal.getByRole("link", { name: /Events/ });
    expect(link.getAttribute("href")).toContain("/events?cameras=front_yard");
  });

  it("zooms with the wheel, pans while dragging and resets", async () => {
    stubModalFetch();
    renderModal(hereCamera);
    const viewport = document.querySelector<HTMLElement>(".live-zoom-viewport")!;
    const stage = document.querySelector<HTMLElement>(".live-zoom-stage")!;
    expect(stage).toHaveAttribute("data-zoom", "1");
    const reset = screen.getByRole("button", { name: "Reset zoom" });
    expect(reset).toBeDisabled();

    fireEvent.wheel(viewport, { deltaY: -100 });
    expect(stage).toHaveAttribute("data-zoom", "1.25");
    fireEvent.wheel(viewport, { deltaY: -100 });
    fireEvent.wheel(viewport, { deltaY: -100 });
    expect(stage).toHaveAttribute("data-zoom", "1.75");
    expect(stage.style.transform).toContain("scale(1.75)");
    expect(reset).not.toBeDisabled();

    fireEvent.pointerDown(viewport, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(viewport, { clientX: 150, clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(viewport, { pointerId: 1 });
    expect(stage.style.transform).toMatch(/translate\((?!0px, 0px)/);

    for (let i = 0; i < 20; i += 1) fireEvent.wheel(viewport, { deltaY: -100 });
    expect(stage).toHaveAttribute("data-zoom", "4");

    fireEvent.click(reset);
    expect(stage).toHaveAttribute("data-zoom", "1");
    expect(stage.style.transform).toContain("translate(0px, 0px) scale(1)");
  });

  it("toggles the stream stats panel", async () => {
    stubModalFetch();
    const { modal } = renderModal(hereCamera);
    expect(document.querySelector(".live-stream-stats")).toBeNull();

    fireEvent.click(modal.getByRole("button", { name: "Show stream stats" }));
    const panel = await waitFor(() => {
      const el = document.querySelector(".live-stream-stats");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(panel).toHaveTextContent("Stream type");
    expect(panel).toHaveTextContent("Bandwidth");
    expect(panel).toHaveTextContent("Dropped frames");
    expect(panel).toHaveTextContent("Resolution");
    expect(modal.getByRole("button", { name: "Hide stream stats" })).toBeInTheDocument();
  });

  it("tags how many people are in view", () => {
    stubModalFetch();
    const two: LiveCamera = { ...hereCamera, overview: { ...hereCamera.overview!, persons: 2 } };
    const first = renderModal(two);
    expect(first.modal.getByLabelText("2 people in view")).toHaveTextContent("2");
    cleanup();

    clearAudioCache();
    FakeWebSocket.instances = [];
    const one: LiveCamera = { ...hereCamera, overview: { ...hereCamera.overview!, persons: 1 } };
    const second = renderModal(one);
    expect(second.modal.getByLabelText("1 person in view")).toHaveTextContent("1");
  });

  it("shows no person tag without people", () => {
    stubModalFetch();
    const { modal } = renderModal(hereCamera);
    expect(modal.queryByLabelText(/in view/)).toBeNull();
  });

  it("shows an offline camera without stream or snapshot controls", () => {
    stubModalFetch();
    const { modal } = renderModal(offlineCamera);

    expect(modal.getAllByText("Garage").length).toBeGreaterThan(0);
    expect(modal.getByText("on nvr-b")).toBeInTheDocument();
    expect(modal.getByText("Recorded by nvr-b")).toBeInTheDocument();
    expect(modal.getByText("Active on")).toBeInTheDocument();
    expect(modal.getByText("not running here")).toBeInTheDocument();
    expect(modal.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(modal.queryByRole("button", { name: "Fullscreen" })).toBeNull();
    expect(modal.queryByRole("button", { name: "Snapshot" })).toBeNull();
    expect(modal.getByText(/Snapshots are only available on the node that records this camera/)).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("labels an owner-only camera as assigned, not active or recorded", () => {
    stubModalFetch();
    const ownerOnly: LiveCamera = { name: "garage", owner: "nvr-b", running_here: false };
    const { modal } = renderModal(ownerOnly);

    expect(modal.getByText("Assigned to nvr-b")).toBeInTheDocument();
    expect(modal.getByText("assigned to nvr-b")).toBeInTheDocument();
    expect(modal.getByText("Assigned to")).toBeInTheDocument();
    expect(modal.queryByText("Active on")).toBeNull();
    expect(modal.queryByText(/Recorded by nvr-b/)).toBeNull();
    expect(modal.getByText(/Snapshots are only available on the node that records this camera/)).toBeInTheDocument();
  });

  it("does not claim a disabled camera with a pool owner is active when the overview is unavailable", () => {
    stubModalFetch();
    const poolOwner: LiveCamera = { name: "garden", owner: "lab", running_here: false };
    const { modal } = renderModal(poolOwner);
    expect(modal.getByText("Assigned to lab")).toBeInTheDocument();
    expect(modal.queryByText(/active on lab|Recorded by lab/)).toBeNull();
    expect(modal.queryByText("Active on")).toBeNull();
  });

  it("shows disabled and unassigned cameras honestly", () => {
    stubModalFetch();
    const disabled = renderModal(disabledCamera);
    expect(disabled.modal.getByText("Disabled in pool")).toBeInTheDocument();
    expect(disabled.modal.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(disabled.modal.queryByRole("button", { name: "Snapshot" })).toBeNull();
    cleanup();

    clearAudioCache();
    const unassigned = renderModal(unassignedCamera);
    expect(unassigned.modal.getByText("Not assigned to a node")).toBeInTheDocument();
    expect(unassigned.modal.queryByRole("button", { name: "Pause" })).toBeNull();
  });

  it("closes the stream while the tab is hidden and reconnects when it is shown again", async () => {
    stubModalFetch();
    let state: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    const { modal } = renderModal(hereCamera);
    expect(FakeWebSocket.instances).toHaveLength(1);

    state = "hidden";
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(FakeWebSocket.instances[0].closed).toBe(true));
    expect(modal.getByText("Stream paused")).toBeInTheDocument();

    state = "visible";
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  });

  it("keeps the fullscreen stage foreground light so the Events link is legible", async () => {
    stubFullscreen();
    stubModalFetch();
    const { modal } = renderModal(hereCamera);

    fireEvent.click(modal.getByRole("button", { name: "Fullscreen" }));
    await waitFor(() => expect(document.querySelector(".live-expand-stage")).toHaveClass("is-fullscreen"));
    const stage = document.querySelector<HTMLElement>(".live-expand-stage")!;
    expect(stage.style.color).toBe("rgb(255, 255, 255)");
    expect(modal.getByRole("link", { name: /Events/ })).toBeInTheDocument();
  });

  it("shows a runtime error and retries the stream", async () => {
    stubModalFetch();
    const failing: LiveCamera = {
      ...hereCamera,
      runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" },
    };
    const { rerender } = render(
      <MemoryRouter initialEntries={["/"]}>
        <LiveCameraModal camera={failing} onClose={() => {}} />
      </MemoryRouter>,
    );
    const modal = within(screen.getByRole("dialog"));
    expect(await modal.findByText("connection refused")).toBeInTheDocument();
    fireEvent.click(modal.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    const recovered: LiveCamera = {
      ...hereCamera,
      runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1, last_error: "old error" },
    };
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <LiveCameraModal camera={recovered} onClose={() => {}} />
      </MemoryRouter>,
    );
    const next = within(screen.getByRole("dialog"));
    expect(next.getByText("Last stream error")).toBeInTheDocument();
    expect(next.getByText("old error")).toBeInTheDocument();
  });
});
