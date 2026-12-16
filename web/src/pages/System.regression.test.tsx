import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import System from "./System";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { richAnswer, richOverview, richStatus, stubViewportWidth, textResponse } from "../test/systemFixtures";
import type { SystemStatus } from "../hooks/useSystemStatus";
import type { Overview } from "../hooks/useSystemOverview";

beforeEach(() => {
  stubAntdEnvironment();
  stubViewportWidth(1440);
  document.title = "Aerie";
  window.history.replaceState(null, "", "/aerie/#/system");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  document.title = "Aerie";
});

const standaloneStatus: SystemStatus = {
  ...richStatus,
  node: "solo",
  mesh: undefined,
  cameras: [],
  archive: { supported: false, ready: false, recordings: 0, bytes: 0, cameras: {} },
  upload: { sink: "s3://media", queued: 0, in_flight: 0, uploaded: 0, bytes: 0, failures: 0 },
  buffer: { used: 0, evicted_from_hot_window: 0, evicted_before_upload: 0 },
};

const standaloneOverview: Overview = {
  node: "solo",
  mesh: false,
  settling: false,
  failure_timeout: 0,
  pool_version: 7,
  cameras: [],
  uploads: { cameras: [], in_progress: [], log: [] },
  discovery: { auto: false, found: 0, added: 0 },
  storage: { type: "s3", name: "S3 storage", detail: "media", total: 0, used: 0, recordings: 0, bytes: 0, queued: 0, failures: 0 },
  nodes: [
    {
      id: "solo",
      self: true,
      up: 120,
      seen: 0,
      weight: 1,
      platform: "darwin",
      leader: true,
      labels: [],
      mem_budget: 1_000_000_000,
      pool_version: 7,
      load: {
        cores: 10,
        cpu: -1,
        own: 0.4,
        upload: -1,
        net_in: -1,
        net_out: -1,
        disk_read: -1,
        disk_write: -1,
        mem_used: 0,
        received: 0,
        sent: 0,
        disk_total: 0,
        disk_free: 0,
        clients: 1,
        viewers: 0,
      },
    },
  ],
};

// standaloneAnswer mimics a node without nvr.config: the extended routes are
// not registered (plain Go 404s) and /api/stats serves Aerie's status shape.
function standaloneAnswer(overrides: Record<string, () => Response> = {}): (url: string) => Response {
  return (url: string) => {
    if (overrides[url]) return overrides[url]();
    switch (url) {
      case "/api/health":
        return jsonResponse({ status: "ok", node: "solo" });
      case "/api/aerie/stats":
        return jsonResponse(standaloneStatus);
      case "/api/aerie/overview":
        return jsonResponse(standaloneOverview);
      case "/api/stats":
        return jsonResponse(standaloneStatus);
      case "/api/version":
      case "/api/stats/history":
      case "/api/logs/aerie":
        return textResponse("404 page not found\n", 404, "Not Found");
      default:
        if (url.startsWith("/api/recordings/")) return textResponse("404 page not found\n", 404, "Not Found");
        throw new Error(`unexpected request ${url}`);
    }
  };
}

describe("System page regression", () => {
  it("renders overview, metrics, charts, cameras, mesh, storage and logs from the node APIs", async () => {
    stubFetch((url) => richAnswer(url));
    render(<System />);

    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    await screen.findByText("v0.16.3-aerie", { exact: true }, { timeout: 3000 });

    // Hero: identity, health, version, uptime, mesh state and controls.
    expect(screen.getByText("lab")).toBeInTheDocument();
    expect(screen.getByText("pool v7")).toBeInTheDocument();
    expect(screen.getByText("health: ok")).toBeInTheDocument();
    expect(screen.getByText("up 1h 2m")).toBeInTheDocument();
    expect(screen.getByText("mesh · 2 devices")).toBeInTheDocument();
    expect(screen.getByText("leader: alpha")).toBeInTheDocument();
    expect(screen.getAllByText("draining").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("switch", { name: "Refresh every 5 seconds" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh now" })).toBeInTheDocument();
    expect(screen.getByText(/Last refreshed: /)).toBeInTheDocument();
    expect(document.title).toBe("General Stats - Aerie");

    // The four metric cards and their contents.
    expect(screen.getAllByText("Memory").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Upload").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Archive")).toBeInTheDocument();
    expect(screen.getByText("Buffer")).toBeInTheDocument();
    expect(screen.getByText("200.0 MB")).toBeInTheDocument();
    expect(screen.getByText("Uploads are failing")).toBeInTheDocument();
    expect(screen.getAllByText("bucket is read only").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("failing")).toBeInTheDocument();
    expect(screen.getAllByText("s3 timeout").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("The archive reports an error").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("index lagging").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("3.0 GB of 4.0 GB quota used")).toBeInTheDocument();

    // Resource history charts exist for every metric (placeholder or drawn),
    // show their 5 min span and expose a visible min/max/latest summary.
    for (const name of [
      "Memory used over time",
      "CPU over time",
      "Upload rate over time",
      "Camera FPS over time",
      "Network over time",
      "Disk I/O over time",
      "Buffer memory over time",
      "Pending upload over time",
    ]) {
      expect(screen.getByRole("img", { name })).toBeInTheDocument();
    }
    expect(screen.getAllByText("last 5 min").length).toBeGreaterThanOrEqual(8);
    expect(screen.getAllByText("min 20.0% · max 20.0% · latest 20.0%").length).toBeGreaterThanOrEqual(1);
    const cpuChart = screen.getByRole("img", { name: "CPU over time" });
    expect(cpuChart).toHaveAccessibleDescription(/min 1\.5% · max 12\.0% · latest Aerie 1\.5%, Machine 12\.0%/);

    // Node and pipeline details.
    expect(screen.getByText("This node")).toBeInTheDocument();
    expect(screen.getAllByText("alpha").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("auto · 2 found · 1 added")).toBeInTheDocument();
    expect(screen.getByText("2 samples")).toBeInTheDocument();
    expect(screen.getByText("Pipeline")).toBeInTheDocument();
    expect(screen.getByText("API 0.16.3-aerie")).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "Server stats history: camera and motion frames per second" })).toHaveLength(2);

    // Cameras table, recorder/state semantics and expanded detail.
    expect(screen.getByRole("heading", { name: "Cameras" })).toBeInTheDocument();
    for (const title of ["Camera", "Recording", "State", "FPS", "Motion", "In memory", "Waiting to upload", "Error"]) {
      expect(screen.getAllByRole("columnheader", { name: title }).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.getAllByText("cam0").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("here")).toBeInTheDocument();
    expect(screen.getByText("on edge")).toBeInTheDocument();
    expect(screen.queryByText("on edge-2")).not.toBeInTheDocument();
    expect(screen.getByText("Moving to edge-2")).toBeInTheDocument();
    expect(screen.getByText("late frames")).toBeInTheDocument();
    expect(screen.getByText("camera reconnecting")).toBeInTheDocument();
    // Queue failures and queue.last_error are visible in the row.
    expect(screen.getAllByText("2 failures").length).toBeGreaterThanOrEqual(1);
    // cam0 expands through the URL-backed camera selection.
    fireEvent.click(screen.getByRole("button", { name: "Show details for cam0" }));
    expect(await screen.findByText("Memory buffer", { exact: true }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getAllByText("Upload queue").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Hot window")).toBeInTheDocument();
    expect(screen.getAllByText("123.4 MB/h").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("62.5%").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Assigned owner")).toBeInTheDocument();
    expect(screen.getByText("Active on")).toBeInTheDocument();
    expect(screen.getByText("FPS history")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Camera FPS history" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Motion FPS history" })).toBeInTheDocument();
    expect(screen.getByText("min 24.0 fps · max 25.0 fps · latest 24.0 fps")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/system?view=cameras&camera=cam0");
    expect(screen.getByRole("button", { name: "Hide details for cam0" })).toBeInTheDocument();

    // Mesh.
    expect(screen.getByRole("heading", { name: "Mesh" })).toBeInTheDocument();
    expect(screen.getByText("2 members")).toBeInTheDocument();
    expect(screen.getByText("failure timeout 15s")).toBeInTheDocument();
    expect(screen.getByText("Heartbeats: 20 sent · 18 received · 2 rejected")).toBeInTheDocument();
    expect(screen.getByText("this node")).toBeInTheDocument();
    expect(screen.getAllByText("leader").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("edge · 2.5 ms · 5% loss · 1 hop")).toBeInTheDocument();

    // Storage.
    expect(screen.getByRole("heading", { name: "Storage" })).toBeInTheDocument();
    expect(screen.getByText("Storage target")).toBeInTheDocument();
    expect(screen.getByText("Recordings and retention")).toBeInTheDocument();
    expect(screen.getAllByText("3.0 GB of 4.0 GB").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("bucket is read only").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("By camera")).toBeInTheDocument();
    expect(screen.getByText("2026-12-21")).toBeInTheDocument();
    expect(screen.getByText("12.5 MB/h")).toBeInTheDocument();
    expect(screen.getByLabelText("Archive quota used")).toBeInTheDocument();
    expect(screen.getByText("Other")).toBeInTheDocument();
    expect(screen.getByText("Unused")).toBeInTheDocument();
    expect(screen.getByLabelText("cam0 share of quota")).toBeInTheDocument();
    expect(screen.getByLabelText("Other share of quota")).toBeInTheDocument();
    expect(screen.getByLabelText("Unused share of quota")).toBeInTheDocument();

    // Activity and logs.
    expect(screen.getByRole("heading", { name: "Activity & logs" })).toBeInTheDocument();
    expect(screen.getByText("Upload activity")).toBeInTheDocument();
    expect(screen.getByText("Some recent uploads failed")).toBeInTheDocument();
    expect(screen.getByText("cam0/2026/12/22/ok_m64.ts")).toBeInTheDocument();
    expect(screen.getByText("503 slow down", { selector: "div" })).toBeInTheDocument();
    expect(screen.getByText("Server stats history")).toBeInTheDocument();
    expect(screen.getByText("Node log")).toBeInTheDocument();
    const logRegion = screen.getByLabelText("Node log");
    expect(logRegion.tagName.toLowerCase()).toBe("pre");
    expect(logRegion).toHaveAttribute("tabindex", "0");
    expect(logRegion.textContent).toContain("Aerie logs to its standard error");

    // Section navigation updates the deep-linkable hash, title and history.
    fireEvent.click(screen.getByText("Logs"));
    expect(window.location.hash).toBe("#/system?view=logs");
    await waitFor(() => expect(document.title).toBe("Logs - Aerie"));
  });

  it("opens deep-linked cameras and expanded camera details from the URL", async () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=cameras&camera=cam0");
    stubFetch((url) => richAnswer(url));
    render(<System />);

    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText("Memory buffer", { exact: true }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide details for cam0" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#/system?view=cameras&camera=cam0");
    expect(document.title).toBe("Cameras Stats - Aerie");
  });

  it("reports a standalone node honestly when the extended API is off and metrics are not measured", async () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=mesh");
    const fetchMock = stubFetch(standaloneAnswer());
    render(<System />);

    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Extended stats API is off on this node")).toBeInTheDocument());
    expect(window.location.hash).toBe("#/system");
    expect(screen.queryByText("Mesh")).not.toBeInTheDocument();
    expect(screen.getAllByText("standalone").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("heading", { name: "Mesh" })).not.toBeInTheDocument();
    expect(screen.getByText("Not supported")).toBeInTheDocument();
    expect(screen.getAllByText("not measured on this platform").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("img", { name: "Camera FPS over time" })).toHaveTextContent("No cameras in the pool");
    expect(screen.getAllByText("not reported").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("No data").length).toBeGreaterThanOrEqual(1);
    // One honest notice replaces raw 404s everywhere.
    expect(screen.getAllByText(/Not available – extended stats API is off/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/404 page not found/)).not.toBeInTheDocument();
    expect(screen.getAllByText("unavailable").length).toBeGreaterThanOrEqual(1);
    // Version and stats were probed; the skipped endpoints were not requested.
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls).not.toContain("/api/stats/history");
    expect(urls.some((u) => u.startsWith("/api/recordings/summary"))).toBe(false);
    expect(urls).not.toContain("/api/recordings/storage");
    expect(urls).not.toContain("/api/logs/aerie");
  });

  it("falls back to Aerie camera and upload traffic and own CPU when machine counters are unknown", async () => {
    const overview: Overview = {
      ...standaloneOverview,
      cameras: [
        {
          name: "cam0",
          owner: "solo",
          active: "solo",
          rate: 250_000,
          motion: false,
          fps: 25,
          upload: true,
          on: true,
          memory_bytes: 0,
          pending_bytes: 0,
          pending_segments: 0,
        },
        {
          name: "cam1",
          rate: 100_000,
          motion: false,
          fps: 10,
          upload: true,
          on: true,
          memory_bytes: 0,
          pending_bytes: 0,
          pending_segments: 0,
        },
      ],
      nodes: [
        {
          ...standaloneOverview.nodes[0],
          load: {
            ...standaloneOverview.nodes[0].load,
            upload: 150_000,
            own: 0.4,
            cpu: -1,
            net_in: -1,
            net_out: -1,
            cameras: { cam0: 250_000 },
          },
        },
      ],
    };
    const status: SystemStatus = { ...standaloneStatus, cameras: [], mesh: undefined };
    stubFetch((url) =>
      richAnswer(url, {
        "/api/aerie/stats": () => jsonResponse(status),
        "/api/aerie/overview": () => jsonResponse(overview),
      }),
    );
    render(<System />);
    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Aerie traffic (camera + upload rates)")).toBeInTheDocument();
    // Only this node's cam0 (250 KB/s) is counted; cam1 (100 KB/s) is remote.
    expect(screen.getByText("↓ 250 KB/s ↑ 150 KB/s")).toBeInTheDocument();
    expect(screen.getByText("0.4% Aerie")).toBeInTheDocument();
    expect(screen.getByText(/Aerie's share · machine CPU not measured/)).toBeInTheDocument();
    const networkChart = screen.getByRole("img", { name: "Network over time" });
    expect(networkChart.tagName.toLowerCase()).toBe("svg");
    expect(networkChart.querySelectorAll("path").length).toBe(4);
  });

  it("keeps the page usable and warns when the overview cannot be read", async () => {
    stubFetch((url) =>
      richAnswer(url, {
        "/api/aerie/overview": () => jsonResponse({ message: "overview broken" }, 500, "Internal Server Error"),
      }),
    );
    render(<System />);

    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText("The node overview cannot be read", { exact: true }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("overview broken")).toBeInTheDocument();
    expect(screen.getAllByText("Memory").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("cam0").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/The node overview is unavailable: overview broken/).length).toBeGreaterThanOrEqual(1);
    // Memory and FPS still plot from Aerie's own status; load-derived charts
    // show an honest placeholder instead of stale flat lines.
    expect(screen.getByRole("img", { name: "Memory used over time" }).tagName.toLowerCase()).toBe("svg");
    expect(screen.getByRole("img", { name: "Camera FPS over time" }).tagName.toLowerCase()).toBe("svg");
    const cpu = screen.getByRole("img", { name: "CPU over time" });
    expect(cpu.tagName.toLowerCase()).toBe("div");
    expect(cpu).toHaveTextContent("Overview unavailable");
    expect(screen.getByRole("img", { name: "Network over time" })).toHaveTextContent("Overview unavailable");
    expect(screen.queryAllByText("not measured on this platform")).toHaveLength(0);
    expect(screen.getAllByText("overview unavailable").length).toBeGreaterThanOrEqual(3);
  });

  it("reports overview unavailability instead of platform limits when the overview fails after a healthy load", async () => {
    let broken = false;
    stubFetch((url) => {
      if (url === "/api/aerie/overview" && broken) {
        return jsonResponse({ message: "overview broken later" }, 500, "Internal Server Error");
      }
      return richAnswer(url);
    });
    render(<System />);
    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    await screen.findByText("v0.16.3-aerie", { exact: true }, { timeout: 3000 });
    expect(screen.getByText("12% machine")).toBeInTheDocument();
    expect(screen.getByText("↓ 250 KB/s ↑ 120 KB/s")).toBeInTheDocument();

    broken = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    expect(await screen.findByText("The node overview cannot be read", { exact: true }, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText("overview broken later")).toBeInTheDocument();
    expect(screen.getAllByText("overview unavailable").length).toBeGreaterThanOrEqual(3);
    expect(screen.queryAllByText("not measured on this platform")).toHaveLength(0);
    expect(screen.queryByText("12% machine")).not.toBeInTheDocument();
    expect(screen.queryByText("↓ 250 KB/s ↑ 120 KB/s")).not.toBeInTheDocument();
  });

  it("explains a missing local camera runtime instead of waiting for samples forever", async () => {
    const status: SystemStatus = {
      ...richStatus,
      mesh: undefined,
      cameras: [{ name: "cam1", url: "rtsp://192.0.2.11/cam1", owner: "edge", running_here: false }],
    };
    stubFetch((url) =>
      richAnswer(url, {
        "/api/aerie/stats": () => jsonResponse(status),
      }),
    );
    render(<System />);
    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    const chart = screen.getByRole("img", { name: "Camera FPS over time" });
    expect(chart.tagName.toLowerCase()).toBe("div");
    expect(chart).toHaveTextContent("No cameras streaming here");
    expect(chart).not.toHaveTextContent("Waiting for samples");
  });

  it("does not warn that uploads are failing for a historical failure once storage is healthy", async () => {
    const overview: Overview = {
      ...richOverview,
      storage: { ...richOverview.storage, error: undefined },
      uploads: {
        ...richOverview.uploads,
        log: [
          {
            time: "2026-12-22T08:20:30Z",
            camera: "cam0",
            key: "cam0/2026/12/22/ok_m64.ts",
            size: 1_200_000,
            sent: 1_200_000,
            attempt: 1,
            ok: true,
            duration: 0.014,
          },
        ],
      },
    };
    const status: SystemStatus = {
      ...richStatus,
      upload: { ...richStatus.upload, failures: 2, last_error: "s3 timeout" },
    };
    stubFetch((url) =>
      richAnswer(url, {
        "/api/aerie/stats": () => jsonResponse(status),
        "/api/aerie/overview": () => jsonResponse(overview),
      }),
    );
    render(<System />);
    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    await screen.findByText("v0.16.3-aerie", { exact: true }, { timeout: 3000 });
    expect(screen.queryByText("Uploads are failing")).not.toBeInTheDocument();
    expect(screen.queryByText("failing")).not.toBeInTheDocument();
    // The cumulative failure count stays visible as history.
    const failureCounts = screen.getAllByText("Failures").map((label) => label.nextElementSibling?.textContent);
    expect(failureCounts).toContain("2");
    expect(screen.getAllByText("s3 timeout").length).toBeGreaterThanOrEqual(1);
  });

  it("marks the shared header solid and moves pane padding to the page while mounted", async () => {
    const header = document.createElement("div");
    header.className = "header";
    const pane = document.createElement("div");
    pane.className = "content app-content";
    document.body.appendChild(header);
    document.body.appendChild(pane);
    stubFetch((url) => richAnswer(url));
    const { unmount } = render(<System />);
    await screen.findByRole("heading", { name: "System" }, { timeout: 3000 });
    expect(header.classList.contains("sys-header-solid")).toBe(true);
    expect(pane.classList.contains("sys-pane")).toBe(true);
    unmount();
    expect(header.classList.contains("sys-header-solid")).toBe(false);
    expect(pane.classList.contains("sys-pane")).toBe(false);
    header.remove();
    pane.remove();
  });
});
