import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import Live from "./Live";
import type { Camera } from "../types";
import { clearAudioCache } from "../lib/live";
import { stubFullscreen } from "../test/live";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

// FakeWebSocket keeps the live players from opening a real connection.
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  binaryType = "";
  closed = false;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
  }
}

const cameras: Camera[] = [
  { name: "front", running_here: true },
  { name: "garage", owner: "nvr-b", running_here: false },
  { name: "garden", running_here: false },
];

const richCameras: Camera[] = [
  {
    name: "front",
    running_here: true,
    runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 1 },
    buffer: { segments: 3, memory_bytes: 4 * 1024 * 1024, pending_bytes: 512 * 1024, pending_count: 2 },
  },
  { name: "garage", owner: "nvr-b", running_here: false },
  { name: "garden", running_here: false },
];

const overview = {
  cameras: [
    {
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
    {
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
  ],
};

function blobResponse() {
  return {
    status: 200,
    ok: true,
    statusText: "OK",
    blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }),
  } as unknown as Response;
}

function stubDownloads() {
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:snapshot") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  return vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
}

function RouterProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location">{location.search}</div>
      <button onClick={() => navigate(-1)}>test-back</button>
      <button onClick={() => navigate(1)}>test-forward</button>
    </>
  );
}

function renderLive(initial: string | string[] = "/", initialIndex?: number) {
  return render(
    <MemoryRouter initialEntries={Array.isArray(initial) ? initial : [initial]} initialIndex={initialIndex}>
      <Live />
      <RouterProbe />
    </MemoryRouter>,
  );
}

function stubLiveFetch(overrides?: {
  cameras?: () => Response | Promise<Response>;
  overview?: () => Response | Promise<Response>;
  extra?: (url: string) => Response | Promise<Response> | undefined;
}) {
  return stubFetch((url) => {
    const custom = overrides?.extra?.(url);
    if (custom) return custom;
    if (url === "/api/cameras") return overrides?.cameras ? overrides.cameras() : jsonResponse(richCameras);
    if (url === "/api/aerie/overview") return overrides?.overview ? overrides.overview() : jsonResponse(overview);
    if (url.startsWith("/api/go2rtc/streams/")) {
      return jsonResponse({ producers: [{ medias: ["video, recvonly"] }], consumers: [] });
    }
    if (url.includes("latest.jpg")) return blobResponse();
    return jsonResponse({}, 404, "Not Found");
  });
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
  Object.defineProperty(document, "title", { configurable: true, writable: true, value: "Aerie" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearAudioCache();
  delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
  delete (HTMLElement.prototype as unknown as { requestFullscreen?: unknown }).requestFullscreen;
  delete (document as unknown as { exitFullscreen?: unknown }).exitFullscreen;
});

describe("Live", () => {
  it("shows a skeleton while the cameras load", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((res) => (answer = res))));
    const { container } = renderLive();

    expect(container.querySelector(".ant-skeleton")).not.toBeNull();

    answer(jsonResponse(cameras));
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
  });

  it("shows one card per camera, prettifies names and describes offline cameras", async () => {
    stubLiveFetch({ cameras: () => jsonResponse(cameras), overview: () => jsonResponse({ cameras: [] }) });
    const { container } = renderLive();

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(screen.getAllByText("Front").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Garage").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Garden").length).toBeGreaterThan(0);
    expect(screen.getByRole("img", { name: "Recorded here" })).toBeInTheDocument();
    expect(screen.getByText("Assigned to nvr-b")).toBeInTheDocument();
    expect(screen.getByText("Not assigned to a node")).toBeInTheDocument();
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    expect(FakeWebSocket.instances[0].url).toContain("/live/mse/api/ws?src=front");
  });

  it("shows an error alert when the cameras cannot be read and retries", async () => {
    let fail = true;
    stubLiveFetch({
      cameras: () => (fail ? Promise.reject(new Error("the network is down")) : jsonResponse(richCameras)),
      overview: () => jsonResponse(overview),
    });
    renderLive();

    expect(await screen.findByText("The cameras cannot be read")).toBeInTheDocument();
    expect(screen.getByText("the network is down")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(document.querySelectorAll(".camera-card")).toHaveLength(3));
  });

  it("shows the empty state and links to the SPA Settings cameras tab", async () => {
    stubLiveFetch({ cameras: () => jsonResponse([]), overview: () => jsonResponse({ cameras: [] }) });
    renderLive();

    expect(await screen.findByText("No cameras in the pool.")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Add cameras in Settings" });
    expect(link.getAttribute("href")).toContain("/settings?tab=cameras");
    expect(link.getAttribute("href")).not.toContain("/aerie/settings");
  });

  it("shows an error with Retry when a refresh fails with an empty pool", async () => {
    vi.useFakeTimers();
    let fail = false;
    stubLiveFetch({
      cameras: () => (fail ? jsonResponse({ message: "the node is restarting" }, 500, "Internal Server Error") : jsonResponse([])),
      overview: () => jsonResponse({ cameras: [] }),
    });
    const settle = async () => {
      await act(async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
    };
    renderLive();
    await settle();
    expect(screen.getByText("No cameras in the pool.")).toBeInTheDocument();

    fail = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    await settle();
    expect(screen.getByText("The last refresh failed")).toBeInTheDocument();
    expect(screen.getByText("the node is restarting")).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "Try again" });

    fail = false;
    fireEvent.click(retry);
    await settle();
    expect(screen.queryByText("The last refresh failed")).toBeNull();
    expect(screen.getByText("No cameras in the pool.")).toBeInTheDocument();
  });

  it("filters cameras by name and where they run, and changes grid density", async () => {
    stubLiveFetch();
    const { container } = renderLive();

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    const search = screen.getByLabelText("Search cameras");
    fireEvent.change(search, { target: { value: "garage" } });
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(1));
    expect(screen.queryByText("Front")).toBeNull();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(await screen.findByText("No cameras match the filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    const pick = (label: string) => fireEvent.click(screen.getByRole("radio", { name: label }));

    pick("Not here (2)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(2));
    expect(screen.queryByText("Front")).toBeNull();

    pick("Here (1)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(1));
    expect(screen.getByText("Front")).toBeInTheDocument();

    pick("All (3)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    pick("Compact");
    await waitFor(() => expect(localStorage.getItem("aerie-live-density")).toBe("compact"));
    expect(container.querySelector(".ant-col-lg-6")).not.toBeNull();

    pick("Large");
    await waitFor(() => expect(container.querySelector(".ant-col-lg-12")).not.toBeNull());

    pick("Cozy");
    await waitFor(() => expect(container.querySelector(".ant-col-lg-8")).not.toBeNull());
  });

  it("splits the wall into camera groups with counts and people", async () => {
    const grouped = {
      cameras: [
        { ...overview.cameras[0], persons: 2 },
        { ...overview.cameras[1], persons: 1 },
      ],
      groups: { Yard: ["front"], House: ["garage"] },
    };
    stubLiveFetch({ overview: () => jsonResponse(grouped) });
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    const yard = await screen.findByRole("region", { name: "Group Yard" });
    expect(within(yard).getByRole("heading", { name: "Yard" })).toBeInTheDocument();
    const yardHead = within(yard.querySelector(".live-group-head") as HTMLElement);
    expect(yardHead.getByText("1 camera")).toBeInTheDocument();
    expect(yardHead.getByRole("img", { name: "2 people in view" })).toBeInTheDocument();
    expect(within(yard).getByRole("button", { name: "Open Front" })).toBeInTheDocument();

    const house = screen.getByRole("region", { name: "Group House" });
    const houseHead = within(house.querySelector(".live-group-head") as HTMLElement);
    expect(houseHead.getByRole("img", { name: "1 person in view" })).toBeInTheDocument();

    const ungrouped = screen.getByRole("region", { name: "Group Ungrouped" });
    expect(within(ungrouped).getAllByText("Garden").length).toBeGreaterThan(0);
    expect(within(ungrouped).queryByRole("img", { name: /in view/ })).toBeNull();
    expect(container.querySelectorAll(".live-group")).toHaveLength(3);
  });

  it("keeps the wall flat without camera groups", async () => {
    stubLiveFetch();
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(container.querySelector(".live-group")).toBeNull();
  });

  it("keeps the camera groups when a later overview poll fails", async () => {
    let fail = false;
    const grouped = { cameras: overview.cameras, groups: { Yard: ["front"], House: ["garage"] } };
    stubLiveFetch({
      overview: () => (fail ? jsonResponse({ message: "overview down" }, 500, "Internal Server Error") : jsonResponse(grouped)),
    });
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    await waitFor(() => expect(container.querySelectorAll(".live-group")).toHaveLength(3));

    fail = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh cameras" }));
    expect(await screen.findByText("Camera status is unavailable")).toBeInTheDocument();
    expect(container.querySelectorAll(".live-group")).toHaveLength(3);
    expect(screen.getByRole("region", { name: "Group Yard" })).toBeInTheDocument();
  });

  it("shows overview status and drives pause, resume, reload, snapshot and expand", async () => {
    stubFullscreen();
    const fetchMock = stubLiveFetch({
      extra: (url) => (url.includes("latest.jpg") ? blobResponse() : undefined),
    });
    const clickSpy = stubDownloads();
    const { container } = renderLive();

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(await screen.findByText("250 KB/s")).toBeInTheDocument();
    expect(screen.getByText("24.0 fps")).toBeInTheDocument();
    expect(screen.getByText("motion")).toBeInTheDocument();
    expect(screen.getByText("streaming")).toBeInTheDocument();
    expect(screen.getByText("active on nvr-b")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);

    // Pause closes the stream and shows the paused state.
    fireEvent.click(screen.getByRole("button", { name: "Pause Front" }));
    expect(await screen.findByText("Stream paused")).toBeInTheDocument();
    expect(screen.getByText("PAUSED")).toBeInTheDocument();
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    // Resume opens a new connection.
    fireEvent.click(screen.getByRole("button", { name: "Resume Front" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);

    // Reload replaces the connection.
    fireEvent.click(screen.getByRole("button", { name: "Reload Front stream" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    expect(FakeWebSocket.instances[1].closed).toBe(true);
    expect(FakeWebSocket.instances[2].closed).toBe(false);

    // Snapshot downloads latest.jpg and says so.
    fireEvent.click(screen.getByRole("button", { name: "Snapshot Front" }));
    expect(await screen.findByText(/Snapshot saved: front-\d{8}-\d{6}\.jpg/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/cameras/front/latest.jpg")).toBe(true);
    expect(clickSpy).toHaveBeenCalled();

    // Expand opens the camera dialog and moves the stream there.
    fireEvent.click(screen.getByRole("button", { name: "Expand Front" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Runtime state");
    expect(dialog).toHaveTextContent("Camera rate");
    expect(dialog).toHaveTextContent("rtsp");
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(4));
    expect(FakeWebSocket.instances[2].closed).toBe(true);
    expect(FakeWebSocket.instances[3].closed).toBe(false);
    expect(await screen.findByTestId("location")).toHaveTextContent("?camera=front");
    expect(document.title).toBe("Front - Live - Aerie");

    // Modal controls: snapshot, no audio controls without audio metadata, fullscreen.
    const modal = within(dialog);
    fireEvent.click(modal.getByRole("button", { name: "Snapshot" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("latest.jpg")).length).toBe(2),
    );
    expect(modal.queryByRole("button", { name: "Muted" })).toBeNull();
    expect(modal.queryByRole("button", { name: "Sound on" })).toBeNull();
    expect(modal.getByRole("button", { name: "Fullscreen" })).toBeInTheDocument();
  });

  it("opens the expanded camera from the URL, updates the title and follows Back and Forward", async () => {
    stubLiveFetch();
    renderLive(["/", "/?camera=front"], 1);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Front");
    expect(document.title).toBe("Front - Live - Aerie");
    expect(screen.getByTestId("location")).toHaveTextContent("?camera=front");

    fireEvent.click(screen.getByRole("button", { name: "test-back" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("location")).toHaveTextContent(/^$/);
    expect(document.title).toBe("Live - Aerie");

    fireEvent.click(screen.getByRole("button", { name: "test-forward" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(document.title).toBe("Front - Live - Aerie");
  });

  it("adds a history entry on Expand and closes the dialog by clearing the query", async () => {
    stubLiveFetch();
    renderLive();

    await waitFor(() => expect(document.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(document.title).toBe("Live - Aerie");

    fireEvent.click(screen.getByRole("button", { name: "Expand Front" }));
    const dialog = await screen.findByRole("dialog");
    expect(await screen.findByTestId("location")).toHaveTextContent("?camera=front");
    expect(document.title).toBe("Front - Live - Aerie");

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("location")).toHaveTextContent(/^$/);
    expect(document.title).toBe("Live - Aerie");

    // The wall entry is still there, so Back does not reopen the dialog.
    fireEvent.click(screen.getByRole("button", { name: "test-back" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a camera in a new tab on middle click and ctrl click", async () => {
    stubLiveFetch();
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    const media = screen.getByRole("button", { name: "Open Front" });
    fireEvent(media, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(openSpy).toHaveBeenCalledWith(expect.stringMatching(/#\/\?camera=front$/), "_blank", "noopener,noreferrer");

    fireEvent.click(media, { ctrlKey: true });
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("expands offline and disabled cameras into the modal view", async () => {
    const camList: Camera[] = [
      { name: "garage", owner: "nvr-b", running_here: false },
      { name: "garden", running_here: false },
    ];
    stubLiveFetch({
      cameras: () => jsonResponse(camList),
      overview: () =>
        jsonResponse({
          cameras: [
            { ...overview.cameras[1] },
            { ...overview.cameras[1], name: "garden", owner: "lab", active: "", on: false, rate: 0, motion: false },
          ],
        }),
    });
    renderLive();
    await waitFor(() => expect(document.querySelectorAll(".camera-card")).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: "Open Garage" }));
    let dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Recorded by nvr-b");
    expect(within(dialog).queryByRole("button", { name: "Pause" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Snapshot" })).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("?camera=garage");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Open Garden" }));
    dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Disabled in pool");
    expect(screen.getByTestId("location")).toHaveTextContent("?camera=garden");
  });

  it("shows stills when idle with auto-live, goes live on motion, and persists the toggle", async () => {
    let motion = false;
    const stillOverview = () => ({
      cameras: overview.cameras.map((c) => (c.name === "front" ? { ...c, motion } : c)),
    });
    stubLiveFetch({
      overview: () => jsonResponse(stillOverview()),
    });
    const { container } = renderLive();

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    await waitFor(() => expect(container.querySelector(".cam-still img")).not.toBeNull());
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "still");
    expect(container.querySelector(".cam-still img")!.getAttribute("src")).toMatch(
      /^\/api\/cameras\/front\/latest\.jpg\?t=\d+$/,
    );

    // Motion starts and Refresh revalidates; the tile opens a stream.
    motion = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh cameras" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    expect(container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");
    expect(await screen.findByText("motion")).toBeInTheDocument();
  });

  it("opens a stream for idle cameras when Auto live is switched off and persists it", async () => {
    const idleOverview = {
      cameras: overview.cameras.map((c) => (c.name === "front" ? { ...c, motion: false } : c)),
    };
    stubLiveFetch({ overview: () => jsonResponse(idleOverview) });
    const first = renderLive();

    await waitFor(() => expect(first.container.querySelectorAll(".camera-card")).toHaveLength(3));
    await waitFor(() => expect(first.container.querySelector(".cam-still img")).not.toBeNull());
    expect(FakeWebSocket.instances).toHaveLength(0);

    const auto = screen.getByRole("button", { name: "Auto live" });
    expect(auto).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(auto);
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    expect(localStorage.getItem("aerie-live-auto")).toBe("off");
    expect(first.container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");
    cleanup();

    clearAudioCache();
    FakeWebSocket.instances = [];
    const second = renderLive();
    await waitFor(() => expect(second.container.querySelectorAll(".camera-card")).toHaveLength(3));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    expect(second.container.querySelector(".cam-media")).toHaveAttribute("data-live-mode", "live");
  });

  it("toggles between a one-column list and a two-column grid on phones and persists it", async () => {
    stubLiveFetch();
    const first = renderLive();
    await waitFor(() => expect(first.container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(first.container.querySelector(".ant-col-xs-24")).not.toBeNull();
    expect(first.container.querySelector(".ant-col-xs-12")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Grid" }));
    await waitFor(() => expect(first.container.querySelector(".ant-col-xs-12")).not.toBeNull());
    expect(localStorage.getItem("aerie-live-layout")).toBe("grid");

    fireEvent.click(screen.getByRole("radio", { name: "List" }));
    await waitFor(() => expect(first.container.querySelector(".ant-col-xs-12")).toBeNull());
    expect(localStorage.getItem("aerie-live-layout")).toBe("list");
    cleanup();

    clearAudioCache();
    FakeWebSocket.instances = [];
    localStorage.setItem("aerie-live-layout", "grid");
    const second = renderLive();
    await waitFor(() => expect(second.container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(second.container.querySelector(".ant-col-xs-12")).not.toBeNull();
  });

  it("counts every tile state consistently with the filters, including unassigned cameras", async () => {
    const camList: Camera[] = [
      { name: "front", running_here: true, runtime: { state: "streaming", source: "rtsp", fps: 24, restarts: 0 } },
      { name: "yard", running_here: true, runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" } },
      { name: "garage", owner: "nvr-b", running_here: false },
      { name: "shed", running_here: false },
      { name: "patio", running_here: false },
    ];
    stubLiveFetch({
      cameras: () => jsonResponse(camList),
      overview: () =>
        jsonResponse({
          cameras: [
            { ...overview.cameras[0], name: "front", motion: false },
            { ...overview.cameras[1], name: "garage" },
            { ...overview.cameras[1], name: "shed", owner: "lab", active: "", on: false, rate: 0, motion: false },
          ],
        }),
    });
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(5));
    await waitFor(() =>
      expect(container.querySelector(".live-counts")).toHaveTextContent(
        "1 live · 1 error · 1 elsewhere · 1 disabled · 1 unassigned",
      ),
    );
    expect(screen.getByText("Disabled in pool")).toBeInTheDocument();

    const pick = (label: string) => fireEvent.click(screen.getByRole("radio", { name: label }));
    expect(screen.getByRole("radio", { name: "All (5)" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Here (2)" })).toBeInTheDocument();
    pick("Not here (3)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(screen.queryByText("Front")).toBeNull();
    expect(screen.getAllByText("Shed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Patio").length).toBeGreaterThan(0);
    pick("Here (2)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(2));
    pick("All (5)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(5));
  });

  it("does not claim a pool-owner camera is active when the overview fails", async () => {
    const camList: Camera[] = [
      { name: "front", running_here: true },
      { name: "garden", owner: "lab", running_here: false },
    ];
    stubLiveFetch({
      cameras: () => jsonResponse(camList),
      overview: () => jsonResponse({ message: "overview down" }, 500, "Internal Server Error"),
    });
    renderLive();
    await waitFor(() => expect(document.querySelectorAll(".camera-card")).toHaveLength(2));
    expect(await screen.findByText("Camera status is unavailable")).toBeInTheDocument();
    expect(screen.getByText("Assigned to lab")).toBeInTheDocument();
    expect(screen.queryByText(/active on lab/)).toBeNull();
    expect(screen.queryByText(/Recorded by lab/)).toBeNull();
  });

  it("explains an unknown camera deep link and keeps page shortcuts working", async () => {
    const fs = stubFullscreen();
    stubLiveFetch();
    renderLive(["/?camera=missing"]);

    expect(await screen.findByText("Camera not found")).toBeInTheDocument();
    expect(screen.getByText(/No camera named "missing" is in the pool/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.querySelectorAll(".camera-card")).toHaveLength(3));

    fireEvent.keyDown(window, { key: "f" });
    expect(fs.request).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("Camera not found")).toBeNull());
    expect(screen.getByTestId("location")).toHaveTextContent(/^$/);
  });

  it("portals menus into the fullscreen wall and exits fullscreen when a camera expands", async () => {
    const fs = stubFullscreen();
    stubLiveFetch();
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    fireEvent.click(screen.getByRole("button", { name: "Fullscreen" }));
    await waitFor(() => expect(document.fullscreenElement).toBe(container.querySelector(".live-shell")));
    const shell = container.querySelector(".live-shell")!;

    fireEvent.mouseEnter(screen.getByRole("button", { name: "Refresh cameras" }));
    const tip = await screen.findByText("Refresh cameras and status");
    expect(shell.contains(tip.closest(".ant-tooltip")!)).toBe(true);
    fireEvent.mouseLeave(screen.getByRole("button", { name: "Refresh cameras" }));

    fireEvent.contextMenu(container.querySelector(".cam-media")!);
    const item = await screen.findByText("Reload stream");
    const dropdown = item.closest(".ant-dropdown");
    expect(dropdown).not.toBeNull();
    expect(shell.contains(dropdown!)).toBe(true);

    fireEvent.click(screen.getByText("Expand"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(fs.exit).toHaveBeenCalled();
    await waitFor(() => expect(document.fullscreenElement).toBeNull());
  });

  it("keeps 320px phones on one column even when Grid layout is persisted", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("359px"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    localStorage.setItem("aerie-live-layout", "grid");
    stubLiveFetch();
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(container.querySelector(".ant-col-xs-24")).not.toBeNull();
    expect(container.querySelector(".ant-col-xs-12")).toBeNull();
    expect(screen.getByRole("radio", { name: "Grid" })).toBeDisabled();
    expect(localStorage.getItem("aerie-live-layout")).toBe("grid");
  });

  it("surfaces overview failures as a non-blocking warning and recovers with Try again", async () => {
    let failOverview = true;
    const camList: Camera[] = [{ name: "front", running_here: true }];
    stubLiveFetch({
      cameras: () => jsonResponse(camList),
      overview: () => (failOverview ? jsonResponse({ message: "overview down" }, 500, "Internal Server Error") : jsonResponse(overview)),
    });
    renderLive();

    expect(await screen.findByText("Camera status is unavailable")).toBeInTheDocument();
    expect(screen.getByText("overview down")).toBeInTheDocument();
    expect(screen.getByText("– fps")).toBeInTheDocument();
    expect(screen.getAllByText("–").length).toBeGreaterThan(0);

    failOverview = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("250 KB/s")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Camera status is unavailable")).toBeNull());
  });

  it("shows a loading state on Refresh while cameras and overview reload", async () => {
    const pending: Array<{ url: string; resolve: (r: Response) => void }> = [];
    stubFetch(
      (url) =>
        new Promise<Response>((resolve) => {
          pending.push({ url, resolve });
        }),
    );
    const flush = async () => {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };
    const resolvePending = (only?: string) => {
      const ready = pending.filter((p) => !only || p.url === only);
      for (const p of ready) {
        pending.splice(pending.indexOf(p), 1);
        if (p.url === "/api/cameras") p.resolve(jsonResponse(richCameras));
        else if (p.url === "/api/aerie/overview") p.resolve(jsonResponse(overview));
        else p.resolve(jsonResponse({}, 404, "Not Found"));
      }
    };
    const { container } = renderLive();
    await flush();
    resolvePending("/api/cameras");
    await flush();
    resolvePending("/api/aerie/overview");
    await flush();
    resolvePending();
    await flush();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    const refresh = screen.getByRole("button", { name: "Refresh cameras" });
    expect(refresh).not.toBeDisabled();
    fireEvent.click(refresh);
    await flush();
    const busy = screen.getByRole("button", { name: "Refresh cameras" });
    expect(busy).toBeDisabled();
    expect(pending.some((p) => p.url === "/api/cameras")).toBe(true);
    expect(pending.some((p) => p.url === "/api/aerie/overview")).toBe(true);

    resolvePending();
    await flush();
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh cameras" })).not.toBeDisabled());
  });

  it("matches search by raw and prettified camera names and keeps raw names in URLs", async () => {
    const camList: Camera[] = [
      {
        name: "front_yard",
        running_here: true,
        runtime: { state: "streaming", source: "rtsp", fps: 20, restarts: 0 },
      },
    ];
    const ov = {
      cameras: [{ ...overview.cameras[0], name: "front_yard" }],
    };
    const fetchMock = stubLiveFetch({
      cameras: () => jsonResponse(camList),
      overview: () => jsonResponse(ov),
    });
    const { container } = renderLive();
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(1));
    expect(screen.getByText("Front Yard")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Front Yard" })).toBeInTheDocument();
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    expect(FakeWebSocket.instances[0].url).toContain("src=front_yard");

    fireEvent.change(screen.getByLabelText("Search cameras"), { target: { value: "front yard" } });
    expect(container.querySelectorAll(".camera-card")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Expand Front Yard" }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Snapshot Front Yard" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/cameras/front_yard/latest.jpg")).toBe(true));
  });

  it("hides fullscreen controls when the browser does not support fullscreen", async () => {
    stubLiveFetch();
    renderLive();
    await waitFor(() => expect(document.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(screen.queryByRole("button", { name: "Fullscreen" })).toBeNull();

    cleanup();
    clearAudioCache();
    FakeWebSocket.instances = [];
    stubFullscreen();
    renderLive();
    await waitFor(() => expect(document.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(screen.getByRole("button", { name: "Fullscreen" })).toBeInTheDocument();
  });

  it("shows a camera's runtime error on its card and retries the stream", async () => {
    const failing: Camera[] = [
      {
        name: "front",
        running_here: true,
        runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" },
      },
    ];
    stubLiveFetch({ cameras: () => jsonResponse(failing), overview: () => jsonResponse({ cameras: [] }) });
    const { container } = renderLive();

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(1));
    expect(await screen.findByText("connection refused")).toBeInTheDocument();
    expect(screen.getByText("ERROR")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[0].closed).toBe(true);
  });

  it("shows a message when a snapshot cannot be made", async () => {
    stubLiveFetch({
      extra: (url) =>
        url.includes("latest.jpg") ? jsonResponse({ message: "no picture" }, 404, "Not Found") : undefined,
    });
    const { container } = renderLive();

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "Snapshot Front" }));
    expect(await screen.findByText("This camera has no picture on this node")).toBeInTheDocument();
  });
});
