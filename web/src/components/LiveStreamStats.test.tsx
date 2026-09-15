import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import LiveStreamStats from "./LiveStreamStats";
import type { StreamStats } from "../lib/live";

const stats: StreamStats = {
  streamType: "MSE",
  bandwidth: 250000,
  totalBytes: 2000000,
  totalFrames: 100,
  droppedFrames: 4,
  decodedFrames: 96,
  droppedFrameRate: 0.04,
  latency: 1.25,
  width: 1280,
  height: 720,
};

afterEach(() => cleanup());

describe("LiveStreamStats", () => {
  it("renders the measured figures in the compact overlay", () => {
    const { container } = render(<LiveStreamStats stats={stats} />);
    expect(container.textContent).toContain("MSE");
    expect(container.textContent).toContain("250 KB/s");
    expect(container.textContent).toContain("1280×720");
    expect(container.textContent).toContain("100 frames");
    expect(container.textContent).toContain("4 dropped");
    expect(container.textContent).toContain("4.0%");
  });

  it("renders every field in the full panel", () => {
    render(<LiveStreamStats stats={stats} variant="full" />);
    const text = document.querySelector(".live-stream-stats-full")!.textContent;
    expect(text).toContain("Stream type");
    expect(text).toContain("Bandwidth");
    expect(text).toContain("Resolution");
    expect(text).toContain("Latency");
    expect(text).toContain("1.3 s");
    expect(text).toContain("Total frames");
    expect(text).toContain("Dropped frames");
    expect(text).toContain("Decoded frames");
    expect(text).toContain("96");
    expect(text).toContain("Dropped frame rate");
    expect(text).toContain("4.0%");
    expect(screen.getByText("1280×720")).toBeInTheDocument();
  });

  it("shows dashes before any stats arrive", () => {
    render(<LiveStreamStats variant="full" />);
    const text = document.querySelector(".live-stream-stats-full")!.textContent;
    expect(text).toContain("–");
    expect(text).toContain("MSE");
  });
});
