// Playback reads the jump link Events builds (#/playback?camera=&day=&at=),
// picks that camera and day, and seeks to the event's start.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import Playback from "../Playback";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";
import { DAY, dayBounds } from "../../lib/playback";
import { playbackLink } from "./format";

const cameras = [{ name: "front", running_here: true }, { name: "garage", running_here: true }];

beforeEach(() => {
  stubAntdEnvironment();
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Playback jump from Events", () => {
  it("opens the linked camera and day and seeks to the event start", async () => {
    const day = dayjs().format(DAY);
    const [from, before] = dayBounds(day);
    const at = from + 10 * 3600 + 60;
    window.history.replaceState(null, "", `/#/playback?camera=garage&day=${day}&at=${at}`);
    const recordings = [
      { id: "g1", start_time: from + 10 * 3600, end_time: from + 10 * 3600 + 600, duration: 600, segment_size: 5, motion: 2, objects: 0 },
    ];
    const fetchMock = stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url === `/api/garage/recordings?after=${from}&before=${before}`) return jsonResponse(recordings);
      if (url.startsWith("/api/front/recordings/summary")) return jsonResponse([]);
      if (url.startsWith("/api/garage/recordings/summary")) return jsonResponse([{ day, events: 0, hours: [] }]);
      if (url.startsWith("/api/front/recordings?")) return jsonResponse([]);
      if (url.startsWith("/api/garage/recordings?")) return jsonResponse(recordings);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [day]: true });
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });

    render(<Playback />);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/garage/recordings?after=${from}&before=${before}`, undefined),
    );
    // The player opened the recording covering the event's start.
    expect((await screen.findAllByText(/10:01:00 – 10:10:00/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/No recording at/)).not.toBeInTheDocument();
  });

  it("follows an at= whose padded time belongs to the previous day", async () => {
    const day = dayjs().format(DAY);
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    const [, yBefore] = dayBounds(yesterday);
    const at = yBefore - 2; // 23:59:58 yesterday, like an event at 00:00:02
    window.history.replaceState(null, "", `/#/playback?camera=garage&day=${day}&at=${at}`);
    const recordings = [
      { id: "mid", start_time: yBefore - 300, end_time: yBefore + 600, duration: 900, segment_size: 5, motion: 2, objects: 0 },
    ];
    stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url.startsWith("/api/garage/recordings?")) return jsonResponse(recordings);
      if (url.startsWith("/api/front/recordings")) return jsonResponse([]);
      if (url.includes("/recordings/summary")) return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Playback />);
    expect(await screen.findByText("garage · 23:59:58 – 00:10:00 (+1d)")).toBeInTheDocument();
    expect(screen.getByLabelText("Pick a day")).toHaveValue(yesterday);
  });

  it("says when the linked time has no recording", async () => {
    const day = dayjs().format(DAY);
    const [from, before] = dayBounds(day);
    const at = from + 10 * 3600 + 60;
    window.history.replaceState(null, "", `/#/playback?camera=garage&day=${day}&at=${at}`);
    stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url.startsWith("/api/garage/recordings?")) return jsonResponse([]);
      if (url.startsWith("/api/garage/recordings/summary")) return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      if (url.startsWith("/api/front/recordings")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Playback />);
    expect(await screen.findByText(/No recording at/)).toBeInTheDocument();
    void before;
  });

  it("jumps to the covering recording for an event two seconds after configured midnight", async () => {
    const ui = { timezone: "America/New_York", time_format: "24hour", time_style: "medium" };
    const day = "2023-11-15";
    const [from, before] = dayBounds(day, "America/New_York");
    const eventStart = from + 2;
    const link = playbackLink({ camera: "garage", start_time: eventStart }, ui);
    expect(link).toContain(`day=${day}`);
    expect(link).toContain(`at=${from}`);
    window.history.replaceState(null, "", "/" + link);
    const recordings = [
      { id: "g1", start_time: from, end_time: from + 600, duration: 600, segment_size: 5, motion: 1, objects: 0 },
    ];
    const fetchMock = stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url === "/api/config") return jsonResponse({ ui });
      if (url.startsWith("/api/garage/recordings?")) return jsonResponse(recordings);
      if (url.startsWith("/api/garage/recordings/summary")) return jsonResponse([{ day, events: 0, hours: [] }]);
      if (url.startsWith("/api/front/recordings")) return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [day]: true });
      if (url.startsWith("/api/review/activity/motion")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });

    render(<Playback />);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/garage/recordings?after=${from}&before=${before}`, undefined),
    );
    await waitFor(() => expect(screen.getAllByText(/00:00:00 – 00:10:00/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/No recording at/)).not.toBeInTheDocument();
  });
});
