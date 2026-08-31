import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Live from "./Live";
import type { Camera } from "../types";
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

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Live", () => {
  it("shows a skeleton while the cameras load", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((res) => (answer = res))));
    const { container } = render(<Live />);

    expect(container.querySelector(".ant-skeleton")).not.toBeNull();

    answer(jsonResponse(cameras));
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
  });

  it("shows one card per camera and who records an offline camera", async () => {
    stubFetch(() => jsonResponse(cameras));
    const { container } = render(<Live />);

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(screen.getByText("front")).toBeInTheDocument();
    expect(screen.getByText("here")).toBeInTheDocument();
    expect(screen.getByText("Recorded by nvr-b")).toBeInTheDocument();
    expect(screen.getByText("Recorded by another device")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0].url).toContain("/live/mse/api/ws?src=front");
  });

  it("shows an error alert when the cameras cannot be read", async () => {
    stubFetch(() => {
      throw new Error("the network is down");
    });
    render(<Live />);

    expect(await screen.findByText("The cameras cannot be read")).toBeInTheDocument();
    expect(screen.getByText("the network is down")).toBeInTheDocument();
  });

  it("shows the empty state when the pool has no cameras", async () => {
    stubFetch(() => jsonResponse([]));
    render(<Live />);

    expect(await screen.findByText("No cameras in the pool.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add cameras in Settings" })).toHaveAttribute(
      "href",
      "/aerie/#/settings?tab=cameras",
    );
  });

  it("filters cameras by name and where they run, and changes grid density", async () => {
    stubFetch((url) => (url.includes("/api/aerie/overview") ? jsonResponse(overview) : jsonResponse(richCameras)));
    const { container } = render(<Live />);

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    const search = screen.getByLabelText("Search cameras");
    fireEvent.change(search, { target: { value: "garage" } });
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(1));
    expect(screen.queryByText("front")).toBeNull();

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(await screen.findByText("No cameras match the filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));

    const pick = (label: string) => fireEvent.click(screen.getByRole("radio", { name: label }));

    pick("Elsewhere (2)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(2));
    expect(screen.queryByText("front")).toBeNull();

    pick("Here (1)");
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(1));
    expect(screen.getByText("front")).toBeInTheDocument();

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

  it("shows overview status and drives pause, resume, reload, snapshot and expand", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.includes("/api/aerie/overview")) return jsonResponse(overview);
      if (url.includes("latest.jpg")) return blobResponse();
      return jsonResponse(richCameras);
    });
    const clickSpy = stubDownloads();
    const { container } = render(<Live />);

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(await screen.findByText("250 KB/s")).toBeInTheDocument();
    expect(screen.getByText("24.0 fps")).toBeInTheDocument();
    expect(screen.getByText("motion")).toBeInTheDocument();
    expect(screen.getByText("streaming")).toBeInTheDocument();
    expect(screen.getByText("active on nvr-b")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);

    // Pause closes the stream and shows the paused state.
    fireEvent.click(screen.getByRole("button", { name: "Pause front" }));
    expect(await screen.findByText("Stream paused")).toBeInTheDocument();
    expect(screen.getByText("PAUSED")).toBeInTheDocument();
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    // Resume opens a new connection.
    fireEvent.click(screen.getByRole("button", { name: "Resume front" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[1].closed).toBe(false);

    // Reload replaces the connection.
    fireEvent.click(screen.getByRole("button", { name: "Reload front stream" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    expect(FakeWebSocket.instances[1].closed).toBe(true);
    expect(FakeWebSocket.instances[2].closed).toBe(false);

    // Snapshot downloads latest.jpg and says so.
    fireEvent.click(screen.getByRole("button", { name: "Snapshot front" }));
    expect(await screen.findByText(/Snapshot saved: front-\d{8}-\d{6}\.jpg/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/cameras/front/latest.jpg")).toBe(true);
    expect(clickSpy).toHaveBeenCalled();

    // Expand opens the camera dialog and moves the stream there.
    fireEvent.click(screen.getByRole("button", { name: "Expand front" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Runtime state");
    expect(dialog).toHaveTextContent("Camera rate");
    expect(dialog).toHaveTextContent("rtsp");
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(4));
    expect(FakeWebSocket.instances[2].closed).toBe(true);
    expect(FakeWebSocket.instances[3].closed).toBe(false);

    // Modal controls: snapshot, muted toggle and fullscreen.
    const modal = within(dialog);
    fireEvent.click(modal.getByRole("button", { name: "Snapshot" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("latest.jpg")).length).toBe(2),
    );
    fireEvent.click(modal.getByRole("button", { name: "Muted" }));
    expect(modal.getByRole("button", { name: "Sound on" })).toBeInTheDocument();
    expect(modal.getByRole("button", { name: "Fullscreen" })).toBeInTheDocument();
  });

  it("shows a camera's runtime error on its card and retries the stream", async () => {
    const failing: Camera[] = [
      {
        name: "front",
        running_here: true,
        runtime: { state: "error", source: "rtsp", fps: 0, restarts: 3, last_error: "connection refused" },
      },
    ];
    stubFetch((url) => (url.includes("/api/aerie/overview") ? jsonResponse({ cameras: [] }) : jsonResponse(failing)));
    const { container } = render(<Live />);

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(1));
    expect(await screen.findByText("connection refused")).toBeInTheDocument();
    expect(screen.getByText("ERROR")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    expect(FakeWebSocket.instances[0].closed).toBe(true);
  });

  it("shows a message when a snapshot cannot be made", async () => {
    stubFetch((url) => {
      if (url.includes("latest.jpg")) return jsonResponse({ message: "no picture" }, 404, "Not Found");
      return jsonResponse(richCameras);
    });
    const { container } = render(<Live />);

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "Snapshot front" }));
    expect(await screen.findByText("This camera has no picture on this node")).toBeInTheDocument();
  });
});
