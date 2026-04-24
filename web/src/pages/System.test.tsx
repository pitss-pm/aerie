import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import System from "./System";
import type { SystemStatus } from "../hooks/useSystemStatus";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
});
