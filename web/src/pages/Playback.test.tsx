import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import Playback from "./Playback";
import type { Camera } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { DAY, dayBounds, type MotionBin, type Recording, type SummaryDay } from "../lib/playback";

const cameras: Camera[] = [{ name: "front", running_here: true }];

const today = dayjs().format(DAY);
const [from] = dayBounds(today);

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
    events: 1,
    hours: [
      { hour: "10", duration: 1800, motion: 3, events: 1, objects: 0 },
      { hour: "12", duration: 600, motion: 0, events: 0, objects: 0 },
    ],
  },
];
const motion: MotionBin[] = [{ start_time: from + 10 * 3600 + 300, motion: 60, camera: "front" }];
const events = [
  {
    id: "e1",
    camera: "front",
    label: "person",
    start_time: from + 10 * 3600 + 600,
    end_time: null,
    score: 0.9,
    top_score: 0.9,
    stationary: false,
    box: [0, 0, 0, 0] as [number, number, number, number],
    zones: [],
    entered_zones: [],
    has_clip: false,
    has_snapshot: false,
  },
];

function stubDay(options: { recordings?: Recording[]; error?: boolean; summary?: SummaryDay[] } = {}) {
  const list = options.recordings ?? [recA, recB];
  return stubFetch((url) => {
    if (url === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
    if (url === "/api/cameras") return jsonResponse(cameras);
    if (options.error && url.startsWith("/api/front/recordings?")) {
      return jsonResponse({ message: "storage is down" }, 500, "Internal Server Error");
    }
    if (url.startsWith("/api/front/recordings/summary")) return jsonResponse(options.summary ?? summary);
    if (url.startsWith("/api/events/summary")) return jsonResponse([]);
    if (url.startsWith("/api/front/recordings?")) return jsonResponse(list);
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [today]: true });
    if (url.startsWith("/api/review/activity/motion")) return jsonResponse(motion);
    if (url.startsWith("/api/events?")) return jsonResponse(events);
    throw new Error(`unexpected request ${url}`);
  });
}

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

describe("Playback", () => {
  it("sets Playback - Aerie while mounted and restores the previous title on unmount", async () => {
    stubDay();
    document.title = "Aerie";
    const view = render(<Playback />);
    expect(document.title).toBe("Playback - Aerie");
    await waitFor(() => expect(screen.getByLabelText("Pick a day")).toHaveValue(today), { timeout: 3000 });
    view.unmount();
    expect(document.title).toBe("Aerie");
  });

  it("shows the empty recordings of the first camera", async () => {
    stubFetch((url) => {
      if (url === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url.startsWith("/api/events/summary")) return jsonResponse([]);
      if (url.startsWith("/api/front/recordings/summary")) return jsonResponse([]);
      if (url.startsWith("/api/front/recordings")) return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Playback />);

    expect(await screen.findByText("No recordings for front on this day.", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Recordings")).toBeInTheDocument();
    expect(screen.getByText("Pick a recording or a range to watch.")).toBeInTheDocument();
    expect(await screen.findByText("No recordings on this day")).toBeInTheDocument();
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

  it("shows the day overview, timeline and recordings list", async () => {
    stubDay();
    render(<Playback />);

    expect(await screen.findByText("2 recordings · 40m 0s · 15.7 MB · 1 with motion", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText("40m 0s recorded · 3 motion · 1 event")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 1 event" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "12:00 – 13:00: 10m 0s recorded" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Recording timeline" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Event person at 10:10:00" })).toBeInTheDocument();
    expect(screen.getByText("10:00:00").closest("tr")).toBeInTheDocument();
    expect(screen.getByText("12:00:00").closest("tr")).toBeInTheDocument();
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);
  });

  it("plays a recording from the list and clears the selection", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    const row = screen.getByText("10:00:00").closest("tr") as HTMLElement;

    fireEvent.click(row);

    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${recA.start_time.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
    );
    expect(screen.getByText("front · 10:00:00 – 10:30:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeInTheDocument();
    expect(screen.getByText("10:00:00 – 10:30:00 · 30m 0s")).toBeInTheDocument();
    expect(screen.getByText("Cursor 10:00:00")).toBeInTheDocument();
    expect(screen.queryByText("Pick a recording or a range to watch.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Clear selection/ }));

    expect(screen.getByText("Pick a recording or a range to watch.")).toBeInTheDocument();
    expect(screen.queryByText("front · 10:00:00 – 10:30:00")).toBeNull();
    expect(video.getAttribute("src")).toBeNull();
    expect(screen.getByRole("button", { name: "Play the recording at 10:00:00" })).toBeInTheDocument();
  });

  it("filters the recordings by motion and objects", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });

    fireEvent.click(screen.getByRole("radio", { name: "Motion" }));
    expect(screen.getByText("10:00:00").closest("tr")).toBeInTheDocument();
    expect(screen.queryByText("12:00:00")).toBeNull();
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Objects" }));
    expect(screen.getByText("No recordings with objects on this day.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all recordings" }));
    expect(screen.getByText("12:00:00").closest("tr")).toBeInTheDocument();
  });

  it("plays an hour picked from the hour strip and explains empty hours", async () => {
    stubDay();
    render(<Playback />);
    const ten = await screen.findByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 1 event" }, { timeout: 3000 });

    fireEvent.click(ten);

    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${(from + 10 * 3600).toFixed(3)}/end/${(from + 11 * 3600).toFixed(3)}/master.m3u8`,
    );
    expect(ten).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("10:00:00 – 11:00:00 · 1h 0m")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "02:00 – 03:00: no recordings" }));
    expect(screen.getByText("No recordings in 02:00–03:00.")).toBeInTheDocument();
    expect(screen.getByText("Pick a recording or a range to watch.")).toBeInTheDocument();
    expect(screen.getByText("Cursor 02:00:00")).toBeInTheDocument();
  });

  it("seeks and plays from the timeline with the mouse", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    const track = screen.getByRole("slider", { name: "Recording timeline" });
    track.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 2400, height: 92, right: 2400, bottom: 92, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    // 10:15 is 615 minutes into the day: 615 / 1440 * 2400 = 1025px.
    const x = (615 / 1440) * 2400;
    fireEvent(track, new MouseEvent("pointerdown", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    fireEvent(track, new MouseEvent("pointerup", { clientX: x, bubbles: true, cancelable: true, button: 0 }));

    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${(from + 10 * 3600 + 900).toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
    );
    expect(screen.getByText("10:15:00 – 10:30:00 · 15m 0s")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeInTheDocument();
  });

  it("moves the cursor with the keyboard and reports empty times", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    const track = screen.getByRole("slider", { name: "Recording timeline" });

    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(screen.getByText("Cursor 00:01:00")).toBeInTheDocument();
    fireEvent.keyDown(track, { key: "Enter" });
    expect(screen.getByText("No recording at 00:01:00.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Event person at 10:10:00" }));
    expect(screen.getByText("10:10:00 – 10:30:00 · 20m 0s")).toBeInTheDocument();
  });

  it("navigates to earlier days and back to today, never into the future", async () => {
    const fetchMock = stubDay();
    render(<Playback />);
    const picker = await screen.findByLabelText("Pick a day");
    expect(picker).toHaveValue(today);
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();
    // Today is the last day that can be picked.
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();

    const yesterday = dayjs().subtract(1, "day");
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(picker).toHaveValue(yesterday.format(DAY)));
    const [tFrom, tBefore] = dayBounds(yesterday.format(DAY));
    expect(fetchMock.mock.calls.some(([u]) => String(u) === `/api/front/recordings?after=${tFrom}&before=${tBefore}`)).toBe(true);
    expect(screen.getByRole("button", { name: "Today" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next day" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(picker).toHaveValue(today));
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
  });

  it("jumps to now and reports when nothing is recording", async () => {
    stubDay({ recordings: [] });
    render(<Playback />);
    await screen.findByText("No recordings for front on this day.", undefined, { timeout: 3000 });

    fireEvent.click(screen.getByRole("button", { name: /Now/ }));

    expect(await screen.findByText(/^No recording at \d\d:\d\d:\d\d\.$/)).toBeInTheDocument();
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);
  });

  it("shows the recordings error with a retry", async () => {
    stubDay({ error: true });
    render(<Playback />);

    expect(await screen.findByText("The recordings cannot be read", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("storage is down")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
