import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import Playback from "./Playback";
import type { Camera, Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { DAY, dayBounds, type MotionBin, type Recording, type SummaryDay } from "../lib/playback";

const cameras: Camera[] = [{ name: "front", running_here: true }];
const today = dayjs().format(DAY);
const [from, before] = dayBounds(today);

const recA: Recording = {
  id: "a",
  start_time: from + 10 * 3600,
  end_time: from + 10 * 3600 + 1800,
  duration: 1800,
  segment_size: 10,
  motion: 3,
  objects: 0,
};
const recB: Recording = {
  id: "b",
  start_time: from + 12 * 3600,
  end_time: from + 12 * 3600 + 600,
  duration: 600,
  segment_size: 5,
  motion: 0,
  objects: 0,
};
const summary: SummaryDay[] = [
  {
    day: today,
    events: 2,
    hours: [
      { hour: "10", duration: 1800, motion: 3, events: 1, objects: 0 },
      { hour: "12", duration: 600, motion: 0, events: 0, objects: 0 },
    ],
  },
];
const motion: MotionBin[] = [{ start_time: from + 10 * 3600 + 300, motion: 60, camera: "front" }];

const person: Event = {
  id: "e1",
  camera: "front",
  label: "person",
  sub_label: "adult",
  start_time: from + 10 * 3600 + 600,
  end_time: from + 10 * 3600 + 900,
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 0, 0],
  zones: ["porch"],
  entered_zones: ["porch"],
  has_clip: true,
  has_snapshot: true,
};
const runner: Event = {
  id: "e2",
  camera: "front",
  label: "car",
  sub_label: null,
  start_time: from + 12 * 3600 + 120,
  end_time: null,
  score: 0.6,
  top_score: 0.7,
  stationary: false,
  box: [0, 0, 0, 0],
  zones: [],
  entered_zones: [],
  has_clip: false,
  has_snapshot: false,
};

function stubDay() {
  return stubFetch((url) => {
    if (url === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
    if (url === "/api/cameras") return jsonResponse(cameras);
    if (url.startsWith("/api/events/summary")) return jsonResponse([]);
    if (url.startsWith("/api/front/recordings/summary")) return jsonResponse(summary);
    if (url.startsWith("/api/front/recordings?")) return jsonResponse([recA, recB]);
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [today]: true });
    if (url.startsWith("/api/review/activity/motion")) return jsonResponse(motion);
    if (url.startsWith("/api/events?")) return jsonResponse([person, runner]);
    throw new Error(`unexpected request ${url}`);
  });
}

function mockRect(el: HTMLElement, width = 1000, height = 148) {
  el.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON: () => ({}),
    }) as DOMRect;
}

const xAt = (t: number, width = 1000) => ((t - from) / (before - from)) * width;

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Playback shared timeline", () => {
  it("highlights events across their duration with recording coverage, legend, zoom and minimap", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 5000 });

    const track = screen.getByRole("slider", { name: "Recording timeline" });
    mockRect(track);
    expect(document.querySelectorAll(".review-marker")).toHaveLength(2);
    const personEl = document.querySelector('.review-marker[data-label="person"]') as HTMLElement;
    expect(parseFloat(personEl.style.left)).toBeCloseTo(((10 + 10 / 60) / 24) * 100, 2);
    expect(parseFloat(personEl.style.width)).toBeCloseTo(((5 / 60) / 24) * 100, 3);
    expect(document.querySelector('.review-marker[data-label="car"]')).toHaveAttribute("data-ongoing", "true");
    expect(document.querySelectorAll(".timeline-recording")).toHaveLength(2);

    const legend = document.querySelector(".timeline-legend") as HTMLElement;
    expect(legend).toHaveTextContent("Recording");
    expect(legend).toHaveTextContent("Motion");
    expect(legend).toHaveTextContent("person");
    expect(legend).toHaveTextContent("car");

    expect(document.querySelectorAll(".timeline-minimap-event")).toHaveLength(2);
    expect(document.querySelectorAll(".timeline-minimap-recording")).toHaveLength(2);
    expect(screen.getByTestId("timeline-viewport")).toBeInTheDocument();
    expect(screen.getByTestId("timeline-viewport").style.width).toBe("100%");

    // Zooming in clips the timeline and minimap viewport to six hours.
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("6h")).toBeInTheDocument();
    expect(screen.getByText("09:00 – 15:00")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-bar")).toHaveLength(72);
    expect(parseFloat(screen.getByTestId("timeline-viewport").style.width)).toBeCloseTo(25, 4);
    // The person event at 10:10 and ongoing car at 12:02 stay highlighted.
    expect(document.querySelectorAll(".review-marker")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(screen.getByText("24h")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-bar")).toHaveLength(288);
  });

  it("plays an event's own range when its span is clicked", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 5000 });

    fireEvent.click(screen.getByRole("button", { name: "Event person at 10:10:00" }));

    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${person.start_time.toFixed(3)}/end/${(person.end_time as number).toFixed(3)}/master.m3u8`,
    );
    expect(screen.getByText("10:10:00 – 10:15:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("Cursor 10:10:00")).toBeInTheDocument();
    expect(screen.getByText("front · 10:10:00 – 10:15:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeInTheDocument();
    const carEl = document.querySelector('.review-marker[data-label="car"]') as HTMLElement;
    expect(carEl.style.opacity).toBe("0.28");
  });

  it("seeks the loaded clip by dragging the handlebar and follows playback time", async () => {
    stubDay();
    render(<Playback />);
    const row = (await screen.findByText("10:00:00", undefined, { timeout: 5000 })).closest("tr") as HTMLElement;
    fireEvent.click(row);

    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    const clipSrc = `/vod/front/start/${recA.start_time.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`;
    expect(video.getAttribute("src")).toBe(clipSrc);
    expect(screen.getByText("Cursor 10:00:00")).toBeInTheDocument();
    expect(screen.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeInTheDocument();

    const track = screen.getByRole("slider", { name: "Recording timeline" });
    mockRect(track);
    // Drag the handlebar (top ruler) from 10:00 to 10:15.
    fireEvent.pointerDown(track, { clientX: xAt(from + 10 * 3600), clientY: 10, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(from + 10 * 3600 + 900), clientY: 10, pointerId: 1 });
    expect(screen.getByText("10:15:00", { selector: "div" })).toBeInTheDocument();
    fireEvent.pointerUp(track, { clientX: xAt(from + 10 * 3600 + 900), clientY: 10, pointerId: 1 });

    // Seeking inside the loaded clip keeps the clip and moves the playhead.
    expect(screen.getByText("Cursor 10:15:00")).toBeInTheDocument();
    expect(video.getAttribute("src")).toBe(clipSrc);
    expect(screen.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeInTheDocument();

    // Playback time updates move the timeline playhead without a seek.
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 60 });
    fireEvent.timeUpdate(video);
    await waitFor(() => expect(screen.getByText("Cursor 10:01:00")).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.getByText("10:01:00", { selector: "div" })).toBeInTheDocument();
    expect(video.getAttribute("src")).toBe(clipSrc);

    // The player's own play/pause control still works alongside the timeline.
    const play = screen.queryByRole("button", { name: "Play" });
    if (play) {
      fireEvent.click(play);
      expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Pause" }));
      expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    } else {
      expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    }
    expect(video.getAttribute("src")).toBe(clipSrc);
  });

  it("seeks and plays from the minimap", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 5000 });
    const minimap = screen.getByRole("slider", { name: "Timeline overview" });
    mockRect(minimap, 1000, 34);

    // 12:00 is halfway through the day: play the recording that starts there.
    fireEvent.pointerDown(minimap, { clientX: 500, clientY: 10, pointerId: 2, button: 0 });
    fireEvent.pointerUp(minimap, { clientX: 500, clientY: 10, pointerId: 2 });

    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${recB.start_time.toFixed(3)}/end/${recB.end_time.toFixed(3)}/master.m3u8`,
    );
    expect(screen.getByText("12:00:00 – 12:10:00 · 10m 0s")).toBeInTheDocument();
    expect(screen.getByText("Cursor 12:00:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Playing the recording at 12:00:00" })).toBeInTheDocument();
  });
});
