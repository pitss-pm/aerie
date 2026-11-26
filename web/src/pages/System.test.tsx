import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HashRouter, Link, Route, Routes } from "react-router-dom";
import System from "./System";
import type { SystemStatus } from "../hooks/useSystemStatus";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { richAnswer, richStatus } from "../test/systemFixtures";

const status: SystemStatus = {
  node: "aerie-1",
  pool_version: 3,
  memory: {
    budget: 1_000_000_000,
    used: 100_000_000,
    min: 0,
    max: 2_000_000_000,
    system_total: 4_000_000_000,
    system_available: 2_000_000_000,
    source: "auto",
    pressure: false,
    go_heap_in_use: 100_000_000,
    go_memory_limit: 1_000_000_000,
  },
  buffer: { used: 0, evicted_from_hot_window: 0, evicted_before_upload: 0 },
  upload: { sink: "", queued: 0, in_flight: 0, uploaded: 0, bytes: 0, failures: 0 },
  archive: { supported: false, ready: false, recordings: 0, bytes: 0 },
  cameras: [],
};

beforeEach(() => {
  stubAntdEnvironment();
  document.title = "Aerie";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  document.title = "Aerie";
});

describe("System", () => {
  it("renders the status of an idle node with no cameras or mesh", async () => {
    stubFetch((url) => {
      if (url === "/api/health") return jsonResponse({ status: "ok", node: "aerie-1" });
      if (url === "/api/aerie/stats") return jsonResponse(status);
      throw new Error(`unexpected request ${url}`);
    });
    render(<System />);

    expect(await screen.findByText("System")).toBeInTheDocument();
    expect(screen.getByText("aerie-1")).toBeInTheDocument();
    expect(screen.getByText("pool v3")).toBeInTheDocument();
    expect(screen.getByText("health: ok")).toBeInTheDocument();
    for (const title of ["Memory", "Upload", "Archive", "Buffer", "Cameras"]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
    // The cameras table is empty, and no mesh card is drawn.
    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
    expect(screen.queryByText("Mesh")).not.toBeInTheDocument();
  });

  it("shows an error alert when the status cannot be read", async () => {
    stubFetch(() => {
      throw new Error("the node is unreachable");
    });
    render(<System />);

    expect(await screen.findByText("The node's status cannot be read")).toBeInTheDocument();
    expect(screen.getByText("the node is unreachable")).toBeInTheDocument();
  });

  it("shows a spinner and aria-busy on Refresh now while requests are in flight after mount", async () => {
    window.history.replaceState(null, "", "/aerie/#/system");
    let release: (() => void) | undefined;
    let slow = false;
    stubFetch((url) => {
      if (url === "/api/aerie/stats" && slow) {
        return new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse(richStatus));
        });
      }
      return richAnswer(url);
    });
    render(<System />);
    expect(await screen.findByRole("heading", { name: "System" }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/Last refreshed: /)).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Refresh now" });
    await waitFor(() => expect(button).not.toBeDisabled());
    expect(button).toHaveAttribute("aria-busy", "false");

    slow = true;
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-busy", "true"));
    expect(button).toBeDisabled();
    expect(button.querySelector(".ant-btn-loading-icon")).not.toBeNull();

    release?.();
    await waitFor(() => expect(button).toHaveAttribute("aria-busy", "false"));
    expect(button).not.toBeDisabled();
  });

  it("uses instant scrolling when the user prefers reduced motion and scrolls when re-clicking the active tab", async () => {
    // Initial placement is instant for reduced-motion users; re-clicks are too.
    window.history.replaceState(null, "", "/aerie/#/system");
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    stubFetch((url) => richAnswer(url));
    render(<System />);
    await screen.findByRole("heading", { name: "System" }, { timeout: 3000 });
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(scroll).toHaveBeenCalledWith({ behavior: "auto", block: "start" });

    scroll.mockClear();
    fireEvent.click(screen.getByText("Overview"));
    expect(scroll).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
  });

  it("places the initial view instantly and smooth-scrolls later section changes", async () => {
    window.history.replaceState(null, "", "/aerie/#/system");
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    stubFetch((url) => richAnswer(url));
    render(<System />);
    await screen.findByRole("heading", { name: "System" }, { timeout: 3000 });
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ behavior: "auto", block: "start" }));
    scroll.mockClear();

    fireEvent.click(screen.getByText("Storage 12"));
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ behavior: "smooth", block: "start" }));
  });

  it("waits for overview and details to settle before scrolling a deep link into place", async () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=logs");
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    let releaseOverview: (() => void) | undefined;
    let releaseDetails: (() => void) | undefined;
    const gates = new Map<string, () => void>();
    stubFetch(async (url) => {
      if (url === "/api/aerie/overview") {
        await new Promise<void>((resolve) => {
          releaseOverview = resolve;
          gates.set("overview", resolve);
        });
      }
      if (url === "/api/stats/history") {
        await new Promise<void>((resolve) => {
          releaseDetails = resolve;
          gates.set("details", resolve);
        });
      }
      return richAnswer(url);
    });
    render(<System />);
    await screen.findByRole("heading", { name: "System" }, { timeout: 3000 });
    // Status is in, but overview and history are still pending: do not place yet.
    await waitFor(() => expect(releaseOverview).toBeTypeOf("function"));
    expect(scroll).not.toHaveBeenCalled();

    releaseOverview?.();
    await waitFor(() => expect(releaseDetails).toBeTypeOf("function"));
    expect(scroll).not.toHaveBeenCalled();

    releaseDetails?.();
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ behavior: "auto", block: "start" }));
    const target = scroll.mock.contexts[scroll.mock.contexts.length - 1] as HTMLElement;
    expect(target.id).toBe("system-logs");
    expect(window.location.hash).toBe("#/system?view=logs");
  });

  it("sets a per-view document title and restores the shell title on unmount", async () => {
    window.history.replaceState(null, "", "/aerie/#/system");
    stubFetch((url) => richAnswer(url));
    const { unmount } = render(<System />);
    await screen.findByRole("heading", { name: "System" }, { timeout: 3000 });
    await waitFor(() => expect(document.title).toBe("General Stats - Aerie"));

    fireEvent.click(screen.getByText("Storage 12"));
    await waitFor(() => expect(document.title).toBe("Storage Stats - Aerie"));
    expect(window.location.hash).toBe("#/system?view=storage");

    fireEvent.click(screen.getByText("Logs"));
    await waitFor(() => expect(document.title).toBe("Logs - Aerie"));
    expect(window.location.hash).toBe("#/system?view=logs");

    unmount();
    expect(document.title).toBe("Aerie");
  });

  it("resets the System view when an in-app Link navigates to the clean /system route", async () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=logs");
    stubFetch((url) => richAnswer(url));
    render(
      <HashRouter>
        <Routes>
          <Route path="/system" element={<System />} />
        </Routes>
        <Link to="/system">System</Link>
      </HashRouter>,
    );
    await waitFor(() => expect(document.title).toBe("Logs - Aerie"), { timeout: 3000 });
    expect(window.location.hash).toBe("#/system?view=logs");

    fireEvent.click(screen.getByRole("link", { name: "System" }));
    await waitFor(() => expect(window.location.hash).toBe("#/system"));
    await waitFor(() => expect(document.title).toBe("General Stats - Aerie"));
  });

  it("canonicalises a standalone deep link to the Mesh view back to the overview", async () => {
    window.history.replaceState(null, "", "/aerie/#/system?view=mesh");
    stubFetch((url) => {
      if (url === "/api/health") return jsonResponse({ status: "ok", node: "solo" });
      if (url === "/api/aerie/stats") return jsonResponse({ ...richStatus, node: "solo", mesh: undefined, cameras: [] });
      if (url === "/api/aerie/overview") {
        return jsonResponse({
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
              up: 10,
              seen: 0,
              weight: 1,
              platform: "darwin",
              leader: true,
              labels: [],
              mem_budget: 1_000_000_000,
              pool_version: 7,
              load: { cores: 4, cpu: -1, own: 0.4, upload: -1, net_in: -1, net_out: -1, disk_read: -1, disk_write: -1 },
            },
          ],
        });
      }
      return richAnswer(url);
    });
    render(<System />);
    await screen.findByRole("heading", { name: "System" }, { timeout: 3000 });
    await waitFor(() => expect(window.location.hash).toBe("#/system"));
    expect(screen.queryByRole("heading", { name: "Mesh" })).not.toBeInTheDocument();
    expect(document.title).toBe("General Stats - Aerie");
  });
});
