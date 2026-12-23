import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import LiveCameraCard from "./LiveCameraCard";
import { stubAntdEnvironment, stubFetch, jsonResponse } from "../test/helpers";
import type { LiveCamera, StreamStats } from "../lib/live";

let status = "live";
vi.mock("./MsePlayer", () => ({
  default: function Player({ onState, onStats }: { onState: (s: string) => void; onStats: (s: StreamStats) => void }) {
    useEffect(() => {
      // Like the real player, report after the card has mounted.
      const later = setTimeout(() => {
        onState(status);
        onStats({ latency: 1.26 } as StreamStats);
      });
      return () => clearTimeout(later);
    }, [onState, onStats]);
    return null;
  },
}));

const camera = {
  name: "yard",
  running_here: true,
  runtime: { state: "streaming", fps: 20 },
} as unknown as LiveCamera;

beforeEach(() => {
  stubAntdEnvironment();
  stubFetch(() => jsonResponse({}));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private cb: (e: unknown[]) => void) {}
      observe() {
        this.cb([{ isIntersecting: true, intersectionRatio: 1 }]);
      }
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("lag on a live tile", () => {
  const motion = { ...camera, overview: { motion: true, on: true } } as unknown as LiveCamera;
  const showMoving = () => render(<LiveCameraCard camera={motion} onExpand={() => {}} onNotify={() => {}} />);

  it("is shown beside the frame rate", async () => {
    status = "live";
    showMoving();
    expect(await screen.findByText("lag 1.3 s")).toBeInTheDocument();
  });

  it("is left out while the stream is not live", async () => {
    status = "reconnecting";
    showMoving();
    expect(await screen.findByText("Reconnecting to stream…")).toBeInTheDocument();
    expect(screen.queryByText(/^lag /)).toBeNull();
  });
});
