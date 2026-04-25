import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import Playback from "./Playback";
import type { Camera } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

const cameras: Camera[] = [{ name: "front", running_here: true }];

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Playback", () => {
  it("shows the empty recordings of the first camera", async () => {
    stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url.startsWith("/api/front/recordings")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Playback />);

    expect(await screen.findByText("No recordings for front on this day.")).toBeInTheDocument();
    expect(screen.getByText("Recordings")).toBeInTheDocument();
    expect(screen.getByText("Pick a recording or a range to watch.")).toBeInTheDocument();
  });

  it("shows the empty pool when there are no cameras", async () => {
    stubFetch(() => jsonResponse([]));
    render(<Playback />);

    expect(await screen.findByText("No cameras in the pool.")).toBeInTheDocument();
  });

  it("shows an error alert when the cameras cannot be read", async () => {
    stubFetch(() => {
      throw new Error("the node is unreachable");
    });
    render(<Playback />);

    expect(await screen.findByText("The cameras cannot be read")).toBeInTheDocument();
    expect(screen.getByText("the node is unreachable")).toBeInTheDocument();
  });
});
