import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import LiveCameraCard, { OFF_SCREEN_LINGER_MS } from "./LiveCameraCard";
import { clearAudioCache, type LiveCamera } from "../lib/live";
import { blobResponse, FakeWebSocket, stubDownloads } from "../test/live";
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

const stillCamera: LiveCamera = {
  ...hereCamera,
  overview: { ...hereCamera.overview!, motion: false },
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

const unassignedCamera: LiveCamera = {
  name: "attic",
  running_here: false,
};

function stubCardFetch(extra?: (url: string) => Response | Promise<Response> | undefined) {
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

function stubIntersectionObserver() {
  let callback: IntersectionObserverCallback | undefined;
  const options: IntersectionObserverInit[] = [];
  class FakeIO {
    root = null;
    rootMargin = "";
    thresholds = [];
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    takeRecords() {
      return [];
    }
    constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
      callback = cb;
      options.push(opts ?? {});
    }
  }
  vi.stubGlobal("IntersectionObserver", FakeIO);
  return {
    options,
    leave: () =>
      act(() => {
        callback?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
      }),
    enter: () =>
      act(() => {
        callback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
      }),
  };
}

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearAudioCache();
});

describe("LiveCameraCard", () => {
  it("shows runtime figures and drives pause, resume, reload, snapshot and expand without fake audio controls", async () => {
    const fetchMock = stubCardFetch();
    stubDownloads();
    const onExpand = vi.fn();
    const onNotify = vi.fn();
    render(<LiveCameraCard camera={hereCamera} onExpand={onExpand} onNotify={onNotify} />);

    expect(screen.getAllByText("Front").length).toBeGreaterThan(0);
    expect(screen.getByRole("img", { name: "Recorded here" })).toBeInTheDocument();
    expect(screen.getByText("streaming")).toBeInTheDocument();
    expect(screen.getByText("24.0 fps")).toBeInTheDocument();
    expect(screen.getByText("250 KB/s")).toBeInTheDocument();
    expect(screen.getByText("motion")).toBeInTheDocument();
    expect(screen.getByText("CONNECTING")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Front" })).toHaveAttribute("data-live-mode", "live");
    expect(FakeWebSocket.instances).toHaveLength(1);

    // Video only stream metadata means no Mute/Unmute button.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/go2rtc/streams/front"));
    expect(screen.queryByRole("button", { name: /Unmute/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Snapshot Front" }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith("success", expect.stringMatching(/^Snapshot saved: front-/)));
    expect(fetchMock).toHaveBeenCalledWith("/api/cameras/front/latest.jpg");

    fireEvent.click(screen.getByRole("button", { name: "Expand Front" }));
    expect(onExpand).toHaveBeenCalledWith("front");

    fireEvent.click(screen.getByRole("button", { name: "Pause Front" }));
    expect(screen.getByText("Stream paused")).toBeInTheDocument();
    expect(screen.getByText("PAUSED")).toBeInTheDocument();
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Resume Front" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Reload Front stream" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    expect(FakeWebSocket.instances[1].closed).toBe(true);
    expect(FakeWebSocket.instances[2].closed).toBe(false);
  });

  it("shows audio controls only when the stream advertises audio", async () => {
    stubCardFetch((url) => {
      if (url === "/api/go2rtc/streams/front") {
        return jsonResponse({ producers: [{ medias: ["video, recvonly", "audio, recvonly"] }], consumers: [] });
      }
      return undefined;
    });
    const { container } = render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);

    const unmute = await screen.findByRole("button", { name: "Unmute Front" });
    const video = container.querySelector("video")!;
    expect(video.muted).toBe(true);
    fireEvent.click(unmute);
    expect(screen.getByRole("button", { name: "Mute Front" })).toBeInTheDocument();
    expect(video.muted).toBe(false);
  });

  it("pauses its stream while the camera is expanded", async () => {
    stubCardFetch();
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
    stubCardFetch();
    render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    const ws = FakeWebSocket.instances[0];

    act(() => {
      ws.onmessage?.({ data: JSON.stringify({ type: "error", value: "no video yet" }) } as MessageEvent);
    });
    expect(await screen.findByText("no video yet")).toBeInTheDocument();
    expect(screen.getByText("ERROR")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Front: ERROR");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[0].closed).toBe(true);
  });

  it("shows a still preview instead of connecting while auto-live is idle and goes live on motion", async () => {
    stubCardFetch();
    const { container, rerender } = render(<LiveCameraCard camera={stillCamera} onExpand={() => {}} onNotify={() => {}} />);

    expect(FakeWebSocket.instances).toHaveLength(0);
    const media = container.querySelector(".cam-media")!;
    expect(media).toHaveAttribute("data-live-mode", "still");
    const img = container.querySelector(".cam-still img")!;
    expect(img.getAttribute("src")).toMatch(/^\/api\/cameras\/front\/latest\.jpg\?t=\d+$/);
    expect(screen.getByRole("status")).toHaveTextContent("Front: Still image");
    expect(container.querySelector("video")).toBeNull();

    rerender(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");
    expect(container.querySelector(".cam-still")).toBeNull();
  });

  it("keeps the stream during the grace period after motion stops and then closes it", async () => {
    vi.useFakeTimers();
    stubCardFetch();
    const { container, rerender } = render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0].closed).toBe(false);

    rerender(<LiveCameraCard camera={stillCamera} onExpand={() => {}} onNotify={() => {}} />);
    expect(FakeWebSocket.instances[0].closed).toBe(false);
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");

    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(FakeWebSocket.instances[0].closed).toBe(true);
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "still");
    expect(container.querySelector(".cam-still img")).not.toBeNull();
  });

  it("always plays live when the auto-live toggle is off", () => {
    stubCardFetch();
    render(<LiveCameraCard camera={stillCamera} autoLive={false} onExpand={() => {}} onNotify={() => {}} />);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Open Front" })).toHaveAttribute("data-live-mode", "live");
  });

  it("observes the tile at threshold 0 so any visible part keeps the stream", () => {
    stubCardFetch();
    const io = stubIntersectionObserver();
    render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);

    expect(io.options).toHaveLength(1);
    expect(io.options[0]?.threshold).toBe(0);
  });

  it("keeps the same player when a tile leaves and returns within the linger", () => {
    vi.useFakeTimers();
    stubCardFetch();
    const io = stubIntersectionObserver();
    const { container } = render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const socket = FakeWebSocket.instances[0];
    const video = container.querySelector("video");

    io.leave();
    expect(socket.closed).toBe(false);
    act(() => {
      vi.advanceTimersByTime(OFF_SCREEN_LINGER_MS - 1);
    });
    expect(socket.closed).toBe(false);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(container.querySelector("video")).toBe(video);
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");

    io.enter();
    act(() => {
      vi.advanceTimersByTime(OFF_SCREEN_LINGER_MS);
    });
    expect(socket.closed).toBe(false);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(container.querySelector("video")).toBe(video);
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");
  });

  it("drops the stream after the linger when a tile stays off screen and reconnects on return", () => {
    vi.useFakeTimers();
    stubCardFetch();
    const io = stubIntersectionObserver();
    const { container } = render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const socket = FakeWebSocket.instances[0];

    io.leave();
    act(() => {
      vi.advanceTimersByTime(OFF_SCREEN_LINGER_MS - 1);
    });
    expect(socket.closed).toBe(false);
    expect(container.querySelector("video")).not.toBeNull();
    expect(screen.queryByText("Stream paused")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(socket.closed).toBe(true);
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector(".cam-still img")).not.toBeNull();
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "still");

    io.enter();
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1].closed).toBe(false);
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");
  });

  it("disconnects the stream while the tab is hidden", async () => {
    stubCardFetch();
    let state: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    expect(FakeWebSocket.instances).toHaveLength(1);

    state = "hidden";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(FakeWebSocket.instances[0].closed).toBe(true));
    expect(document.querySelector(".cam-still img")).not.toBeNull();

    state = "visible";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  });

  it("shows the context menu on right click and from the more actions button", async () => {
    stubCardFetch();
    const onExpand = vi.fn();
    const { container } = render(<LiveCameraCard camera={hereCamera} onExpand={onExpand} onNotify={() => {}} />);
    const media = container.querySelector(".cam-media")!;

    fireEvent.contextMenu(media);
    expect(await screen.findByText("Show stream stats")).toBeInTheDocument();
    expect(screen.getByText("Reload stream")).toBeInTheDocument();
    expect(screen.getByText("Snapshot")).toBeInTheDocument();
    expect(screen.getByText("Expand")).toBeInTheDocument();
    expect(screen.queryByText("Disable Camera")).toBeNull();
    expect(screen.queryByText("Mute All Cameras")).toBeNull();
    expect(screen.queryByText("Debug View")).toBeNull();

    expect(container.querySelector(".live-stream-stats")).toBeNull();
    fireEvent.click(screen.getByText("Show stream stats"));
    expect(await screen.findByRole("button", { name: "Open Front" })).toBeInTheDocument();
    await waitFor(() => expect(container.querySelector(".live-stream-stats")).not.toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "More actions for Front" }));
    expect(await screen.findByText("Hide stream stats")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Hide stream stats"));
    await waitFor(() => expect(container.querySelector(".live-stream-stats")).toBeNull());

    fireEvent.contextMenu(media);
    const contextMenu = document.querySelector(".live-context-menu") as HTMLElement;
    expect(contextMenu).not.toBeNull();
    fireEvent.click(within(contextMenu).getByText("Expand"));
    expect(onExpand).toHaveBeenCalledWith("front");
  });

  it("applies the loaded video aspect ratio to the tile and resets on camera change", async () => {
    stubCardFetch();
    const { container, rerender } = render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    const media = container.querySelector(".cam-media")!;
    expect(media).toHaveClass("aspect-video");

    const video = container.querySelector("video")!;
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 2560 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 720 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(container.querySelector(".cam-media")).toHaveClass("aspect-wide"));

    Object.defineProperty(video, "videoWidth", { configurable: true, value: 720 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 1280 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(container.querySelector(".cam-media")).toHaveClass("aspect-tall"));

    rerender(<LiveCameraCard camera={{ ...hereCamera, name: "front_yard" }} onExpand={() => {}} onNotify={() => {}} />);
    await waitFor(() => expect(container.querySelector(".cam-media")).toHaveClass("aspect-video"));
  });

  it("is keyboard accessible, labelled and announces its state", async () => {
    stubCardFetch();
    const onExpand = vi.fn();
    const { container } = render(<LiveCameraCard camera={hereCamera} onExpand={onExpand} onNotify={() => {}} />);

    const media = screen.getByRole("button", { name: "Open Front" });
    expect(media).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(media, { key: "Enter" });
    expect(onExpand).toHaveBeenCalledWith("front");
    fireEvent.keyDown(media, { key: " " });
    expect(onExpand).toHaveBeenCalledTimes(2);

    expect(container.querySelector(".live-state-dot")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".cam-overlay .dot")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("video")).toHaveAttribute("aria-label", "Front live stream");
    expect(screen.getByRole("status")).toHaveTextContent("Front: CONNECTING");

    act(() => {
      FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: "error", value: "boom" }) } as MessageEvent);
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Front: ERROR"));
  });

  it("shows how many people are in view", () => {
    stubCardFetch();
    const withPeople: LiveCamera = { ...hereCamera, overview: { ...hereCamera.overview!, persons: 2 } };
    const { rerender } = render(<LiveCameraCard camera={withPeople} onExpand={() => {}} onNotify={() => {}} />);
    expect(screen.getByRole("img", { name: "2 people in view" })).toHaveTextContent("2");

    const elsewhere: LiveCamera = { ...offlineCamera, overview: { ...offlineCamera.overview!, persons: 1 } };
    rerender(<LiveCameraCard camera={elsewhere} onExpand={() => {}} onNotify={() => {}} />);
    expect(screen.getByRole("img", { name: "1 person in view" })).toBeInTheDocument();
  });

  it("shows no person chip when nobody is in view", () => {
    stubCardFetch();
    render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={() => {}} />);
    expect(screen.queryByRole("img", { name: /in view/ })).toBeNull();
  });

  it("shows an elsewhere camera without a snapshot button", async () => {
    stubCardFetch();
    render(<LiveCameraCard camera={offlineCamera} onExpand={() => {}} onNotify={() => {}} />);

    expect(screen.getAllByText("Garage").length).toBeGreaterThan(0);
    expect(screen.getByText("on nvr-b")).toBeInTheDocument();
    expect(screen.getByText("Recorded by nvr-b")).toBeInTheDocument();
    expect(screen.getByText("active on nvr-b")).toBeInTheDocument();
    expect(screen.getByText("120 KB/s")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Snapshot/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Unmute/ })).toBeNull();
  });

  it("shows a disabled camera in the pool without stream or snapshot controls", () => {
    stubCardFetch();
    const onExpand = vi.fn();
    render(<LiveCameraCard camera={disabledCamera} onExpand={onExpand} onNotify={() => {}} />);

    expect(screen.getAllByText("Garden").length).toBeGreaterThan(0);
    expect(screen.getByText("Disabled in pool")).toBeInTheDocument();
    expect(screen.getByText("disabled", { selector: ".cam-chip" })).toBeInTheDocument();
    expect(screen.queryByText(/active on|Recorded by/)).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Snapshot/ })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Garden: Disabled in pool");

    fireEvent.click(screen.getByRole("button", { name: "Open Garden" }));
    expect(onExpand).toHaveBeenCalledWith("garden");
  });

  it("labels an owner-only camera as assigned without claiming it is recorded there", () => {
    stubCardFetch();
    const ownerOnly: LiveCamera = { name: "garage", owner: "nvr-b", running_here: false };
    render(<LiveCameraCard camera={ownerOnly} onExpand={() => {}} onNotify={() => {}} />);

    expect(screen.getByText("Assigned to nvr-b")).toBeInTheDocument();
    expect(screen.getAllByText("assigned to nvr-b").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Recorded by nvr-b/)).toBeNull();
    expect(screen.queryByText(/active on nvr-b/)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Garage: Assigned to nvr-b");
  });

  it("shows a pool owner as assigned rather than active when the overview is unavailable", () => {
    stubCardFetch();
    const poolOwner: LiveCamera = { name: "garden", owner: "lab", running_here: false };
    render(<LiveCameraCard camera={poolOwner} onExpand={() => {}} onNotify={() => {}} />);

    expect(screen.getByText("Assigned to lab")).toBeInTheDocument();
    expect(screen.queryByText(/active on lab/)).toBeNull();
    expect(screen.queryByText(/Recorded by lab/)).toBeNull();
  });

  it("shows an unassigned camera as not assigned to a node", () => {
    stubCardFetch();
    render(<LiveCameraCard camera={unassignedCamera} onExpand={() => {}} onNotify={() => {}} />);

    expect(screen.getAllByText("Attic").length).toBeGreaterThan(0);
    expect(screen.getByText("Not assigned to a node")).toBeInTheDocument();
    expect(screen.getByText("unassigned", { selector: ".cam-chip" })).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Snapshot/ })).toBeNull();
  });

  it("offers only expand for non-local cameras in the context menu", async () => {
    stubCardFetch();
    const { container } = render(<LiveCameraCard camera={offlineCamera} onExpand={() => {}} onNotify={() => {}} />);
    fireEvent.contextMenu(container.querySelector(".cam-off")!);
    expect(await screen.findByText("Expand")).toBeInTheDocument();
    expect(screen.queryByText("Show stream stats")).toBeNull();
    expect(screen.queryByText("Reload stream")).toBeNull();
    expect(screen.queryByText("Snapshot")).toBeNull();
  });

  it("reports snapshot failures through onNotify", async () => {
    stubCardFetch((url) => {
      if (url.includes("latest.jpg")) return { status: 404, ok: false, statusText: "Not Found" } as unknown as Response;
      return undefined;
    });
    const onNotify = vi.fn();
    render(<LiveCameraCard camera={hereCamera} onExpand={() => {}} onNotify={onNotify} />);

    fireEvent.click(screen.getByRole("button", { name: "Snapshot Front" }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith("error", "This camera has no picture on this node"));
  });
});
