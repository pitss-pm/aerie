// Clock-change day tests, run in America/New_York so local DST rules apply.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import PlaybackHours from "./PlaybackHours";
import PlaybackTimeline from "./PlaybackTimeline";
import Playback from "../pages/Playback";
import type { Camera } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { dayBounds, hourSpans, type Recording, type SummaryDay } from "../lib/playback";

declare const process: { env: Record<string, string | undefined> };
process.env.TZ = "America/New_York";

const utc = (s: string) => Math.floor(new Date(s).getTime() / 1000);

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

describe("PlaybackHours on DST days", () => {
  it("renders 23 real hours on spring forward and labels the skipped hour correctly", () => {
    const onPick = vi.fn();
    render(<PlaybackHours hours={[]} spans={hourSpans("2026-03-08")} selectedHour={null} onPick={onPick} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(23);
    const one = screen.getByRole("button", { name: "01:00 – 03:00: no recordings" });
    expect(screen.queryByRole("button", { name: /^02:00 – 03:00/ })).toBeNull();
    fireEvent.click(one);
    expect(onPick).toHaveBeenCalledWith(1);
    // Ticks follow the real 23 hour day: 6h after midnight is 07:00 local.
    for (const label of ["00:00", "07:00", "13:00", "19:00", "24:00"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByText("06:00")).toBeNull();
  });

  it("renders 25 real hours on fall back with both repeated 01:00 cells", () => {
    const onPick = vi.fn();
    render(<PlaybackHours hours={[]} spans={hourSpans("2026-11-01")} selectedHour={null} onPick={onPick} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(25);
    const first = screen.getByRole("button", { name: "01:00 – 02:00 (first): no recordings" });
    const second = screen.getByRole("button", { name: "01:00 – 02:00 (second): no recordings" });
    fireEvent.click(first);
    fireEvent.click(second);
    expect(onPick.mock.calls.map(([i]) => i)).toEqual([1, 2]);
    for (const label of ["00:00", "05:00", "11:00", "17:00", "24:00"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByText("06:00")).toBeNull();
  });
});

describe("PlaybackTimeline grid on DST days", () => {
  it("draws one grid line per real hour: 23 hours in spring, 25 in autumn", () => {
    const spring = dayBounds("2026-03-08");
    const { unmount } = render(
      <PlaybackTimeline
        from={spring[0]}
        before={spring[1]}
        recordings={[]}
        motion={[]}
        events={[]}
        cursor={null}
        selection={null}
        onSeek={vi.fn()}
        onMoveCursor={vi.fn()}
        onSelectRange={vi.fn()}
        onClearSelection={vi.fn()}
      />,
    );
    expect(document.querySelectorAll(".timeline-grid > div")).toHaveLength(24);
    expect(screen.getByText("07:00")).toBeInTheDocument();
    expect(screen.queryByText("06:00")).toBeNull();
    unmount();

    const fall = dayBounds("2026-11-01");
    render(
      <PlaybackTimeline
        from={fall[0]}
        before={fall[1]}
        recordings={[]}
        motion={[]}
        events={[]}
        cursor={null}
        selection={null}
        onSeek={vi.fn()}
        onMoveCursor={vi.fn()}
        onSelectRange={vi.fn()}
        onClearSelection={vi.fn()}
      />,
    );
    expect(document.querySelectorAll(".timeline-grid > div")).toHaveLength(26);
    expect(screen.getByText("05:00")).toBeInTheDocument();
  });
});

describe("Playback on a DST day", () => {
  it("plays the backend summary hour that matches the clicked cell", async () => {
    const cameras: Camera[] = [{ name: "front", running_here: true }];
    const day = "2026-03-08";
    const [from] = dayBounds(day);
    const rec: Recording = {
      id: "r",
      start_time: utc("2026-03-08T06:00:00Z"),
      end_time: utc("2026-03-08T07:00:00Z"),
      duration: 3600,
      segment_size: 10,
      motion: 1,
      objects: 0,
    };
    const summary: SummaryDay[] = [
      { day, events: 0, hours: [{ hour: "01", duration: 1800, motion: 1, events: 0, objects: 0 }] },
    ];
    stubFetch((url) => {
      if (url === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url.startsWith("/api/front/recordings/summary")) return jsonResponse(summary);
      if (url.startsWith("/api/events/summary")) return jsonResponse([]);
      if (url.startsWith("/api/front/recordings?")) return jsonResponse([rec]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [day]: true });
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      throw new Error(`unexpected ${url}`);
    });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${day}`);
    render(<Playback />);

    const one = await screen.findByRole(
      "button",
      { name: "01:00 – 03:00: 30m 0s recorded, 1 motion" },
      { timeout: 3000 },
    );
    expect(screen.queryByRole("button", { name: /^02:00/ })).toBeNull();
    fireEvent.click(one);
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    // 01:00 EST to 03:00 EDT is 06:00Z to 07:00Z, the hour the backend summary bucketed as "01".
    await waitFor(() =>
      expect(video.getAttribute("src")).toBe(
        `/vod/front/start/${utc("2026-03-08T06:00:00Z").toFixed(3)}/end/${utc("2026-03-08T07:00:00Z").toFixed(3)}/master.m3u8`,
      ),
    );
    expect(screen.getByText("01:00:00 – 03:00:00 · 1h 0m")).toBeInTheDocument();
    expect(one).toHaveAttribute("aria-pressed", "true");
    expect(from).toBe(utc("2026-03-08T05:00:00Z"));
    expect(dayjs(day).format("YYYY-MM-DD")).toBe(day);
  });
});
