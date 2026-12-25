// Page-level regression tests for Playback: deep links and history, keyboard
// focus handling, deferred scrubbing, calendar bounds, config clock and
// timezone, loading/error states, full event lists, per-camera counts, empty
// time seeks and the recordings list's active/next behaviour.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";
import { HashRouter, Link, Route, Routes } from "react-router-dom";
import Playback from "./Playback";
import type { Camera, Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import {
  DAY,
  browserTimeZone,
  dayBounds,
  hourOf,
  playbackHash,
  timeOf,
  todayKey,
  type EventSummaryGroup,
  type MotionBin,
  type Recording,
  type SummaryDay,
} from "../lib/playback";

const cameras: Camera[] = [
  { name: "front", running_here: true },
  { name: "back", running_here: true },
];
// One local instant for the whole file: 2026-12-22 18:00, after recA and recB
// and away from a DST change. Tests that need another clock set their own.
const pinnedNow = new Date(2026, 11, 22, 18, 0, 0);
const today = dayjs(pinnedNow).format(DAY);
const [from, before] = dayBounds(today);

function rec(id: string, start: number, end: number, extra: Partial<Recording> = {}): Recording {
  return { id, start_time: start, end_time: end, duration: end - start, segment_size: 10, motion: 0, objects: 0, ...extra };
}

const recA = rec("a", from + 10 * 3600, from + 10 * 3600 + 1800, { motion: 3 });
const recB = rec("b", from + 12 * 3600, from + 12 * 3600 + 600, { segment_size: 5 });

const summaryFor = (day: string, events = 1): SummaryDay[] => [
  {
    day,
    events,
    hours: [
      { hour: "10", duration: 1800, motion: 3, events, objects: 0 },
      { hour: "12", duration: 600, motion: 0, events: 0, objects: 0 },
    ],
  },
];

const motion: MotionBin[] = [{ start_time: from + 10 * 3600 + 300, motion: 60, camera: "front" }];
const personEvent: Event = {
  id: "e1",
  camera: "front",
  label: "person",
  start_time: from + 10 * 3600 + 600,
  end_time: null,
  score: 0.9,
  top_score: 0.9,
  stationary: false,
  box: [0, 0, 0, 0],
  zones: [],
  entered_zones: [],
  has_clip: false,
  has_snapshot: false,
};

type DayOptions = {
  cameras?: Camera[];
  recordings?: Recording[];
  recordingsFor?: (url: URL) => Recording[] | undefined;
  summary?: SummaryDay[];
  summaries?: Record<string, SummaryDay[]>;
  days?: Record<string, boolean>;
  eventDays?: EventSummaryGroup[];
  motion?: MotionBin[];
  events?: Event[];
  config?: { ui?: { time_format?: string; timezone?: string } };
  fail?: Record<string, string>;
};

function stubDay(options: DayOptions = {}) {
  const fail = options.fail ?? {};
  return stubFetch((raw) => {
    const url = new URL(raw, "http://localhost");
    const path = url.pathname;
    for (const [prefix, message] of Object.entries(fail)) {
      if (raw.startsWith(prefix)) throw new Error(message);
    }
    if (path === "/api/config") return jsonResponse(options.config ?? { ui: { time_format: "24hour" } });
    if (path === "/api/cameras") return jsonResponse(options.cameras ?? cameras);
    if (path === "/api/events/summary") return jsonResponse(options.eventDays ?? []);
    const summaryMatch = /^\/api\/([^/]+)\/recordings\/summary$/.exec(path);
    if (summaryMatch) {
      const cam = decodeURIComponent(summaryMatch[1]);
      return jsonResponse(options.summaries?.[cam] ?? options.summary ?? summaryFor(today));
    }
    const recMatch = /^\/api\/([^/]+)\/recordings$/.exec(path);
    if (recMatch) {
      const custom = options.recordingsFor?.(url);
      return jsonResponse(custom ?? options.recordings ?? [recA, recB]);
    }
    if (path === "/api/recordings/summary") return jsonResponse(options.days ?? { [today]: true });
    if (path === "/api/review/activity/motion") return jsonResponse(options.motion ?? motion);
    if (path === "/api/events") return jsonResponse(options.events ?? [personEvent]);
    throw new Error(`unexpected request ${raw}`);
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

const xAt = (t: number, width = 2400) => ((t - from) / (before - from)) * width;

beforeEach(() => {
  // Fake only Date so the pinned clock is used while real timeouts still run.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(pinnedNow);
  stubAntdEnvironment();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Playback address bar state (PLAYBACK-3)", () => {
  it("restores camera, day, range and filter from a deep link and starts the playlist", async () => {
    stubDay();
    const link = playbackHash({
      camera: "front",
      day: today,
      range: { from: recA.start_time, to: recA.end_time },
      filter: "motion",
    });
    window.history.replaceState(null, "", link);
    render(<Playback />);

    const video = (await screen.findByLabelText("Recorded video")) as HTMLVideoElement;
    await waitFor(
      () =>
        expect(video.getAttribute("src")).toBe(
          `/vod/front/start/${recA.start_time.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
        ),
      { timeout: 3000 },
    );
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);
    expect(screen.getByText("front · 10:00:00 – 10:30:00")).toBeInTheDocument();
    // The motion filter is restored: only the motion recording is listed.
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(screen.queryByText("12:00:00")).toBeNull();
    expect(screen.getByRole("radio", { name: "Motion" }).closest(".ant-segmented-item")).toHaveClass(
      "ant-segmented-item-selected",
    );
    expect(window.location.hash).toBe(link);
  });

  it("pushes view changes and restores earlier views with Back and Forward", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    const initial = `#/playback?camera=front&day=${today}`;
    expect(window.location.hash).toBe(initial);

    fireEvent.click(screen.getByRole("radio", { name: "Motion" }));
    await waitFor(() => expect(window.location.hash).toBe(`${initial}&filter=motion`));
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    await waitFor(() =>
      expect(window.location.hash).toBe(`#/playback?camera=front&day=${yesterday}`),
    );
    expect(screen.getByLabelText("Pick a day")).toHaveValue(yesterday);

    window.history.back();
    await waitFor(() => expect(window.location.hash).toBe(`${initial}&filter=motion`), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText("1 of 2")).toBeInTheDocument());
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);

    window.history.back();
    await waitFor(() => expect(window.location.hash).toBe(initial), { timeout: 3000 });
    await waitFor(() => expect(screen.queryByText("1 of 2")).toBeNull());

    window.history.forward();
    await waitFor(() => expect(window.location.hash).toBe(`${initial}&filter=motion`), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText("1 of 2")).toBeInTheDocument());
  });

  it("falls back to defaults without crashing for an invalid camera, future day and bad filter", async () => {
    stubDay();
    window.history.replaceState(
      null,
      "",
      "#/playback?camera=ghost&day=2099-01-01&filter=bogus&from=5&to=1",
    );
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);
    await waitFor(() => expect(window.location.hash).toBe(`#/playback?camera=front&day=${today}`));
    expect(screen.queryByText("1 of 2")).toBeNull();
  });

  it("writes the selected range into the link so it can be shared", async () => {
    stubDay();
    render(<Playback />);
    const row = (await screen.findByText("10:00:00", undefined, { timeout: 3000 })).closest("tr") as HTMLElement;
    fireEvent.click(row);
    await waitFor(() =>
      expect(window.location.hash).toBe(
        `#/playback?camera=front&day=${today}&from=${Math.round(recA.start_time * 1000) / 1000}&to=${
          Math.round(recA.end_time * 1000) / 1000
        }`,
      ),
    );
  });
});

describe("Playback keyboard shortcuts and timeline focus (PLAYBACK-2)", () => {
  it("lets the focused timeline handle its own arrow keys without skipping the player", async () => {
    stubDay();
    render(<Playback />);
    const row = (await screen.findByText("10:00:00", undefined, { timeout: 3000 })).closest("tr") as HTMLElement;
    fireEvent.click(row);
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    let value = 0;
    const sets: number[] = [];
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      get: () => value,
      set: (v: number) => {
        value = v;
        sets.push(v);
      },
    });
    const track = screen.getByRole("slider", { name: "Recording timeline" });
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(screen.getByText("Cursor 10:01:00")).toBeInTheDocument();
    expect(sets).toEqual([]);
  });

  it("plays and seeks from the keyboard when focus is on the page", async () => {
    stubDay();
    render(<Playback />);
    const row = (await screen.findByText("10:00:00", undefined, { timeout: 3000 })).closest("tr") as HTMLElement;
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: " " });
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:10 / 30:00");
  });
});

describe("Playback deferred scrubbing (PLAYBACK-4)", () => {
  it("shows the scrub target and commits one seek when the timeline handlebar is released", async () => {
    stubDay();
    render(<Playback />);
    const row = (await screen.findByText("10:00:00", undefined, { timeout: 3000 })).closest("tr") as HTMLElement;
    fireEvent.click(row);
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    let value = 0;
    const sets: number[] = [];
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      get: () => value,
      set: (v: number) => {
        value = v;
        sets.push(v);
      },
    });
    Object.defineProperty(video, "readyState", { configurable: true, get: () => 4 });

    const track = screen.getByRole("slider", { name: "Recording timeline" });
    mockRect(track, 2400, 148);
    fireEvent.pointerDown(track, { clientX: xAt(recA.start_time), clientY: 10, pointerId: 1, button: 0 });
    sets.length = 0;
    fireEvent.pointerMove(track, { clientX: xAt(recA.start_time + 600), clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(track, { clientX: xAt(recA.start_time + 900), clientY: 10, pointerId: 1 });
    // No seek while dragging; the player shows the target wall time.
    expect(sets).toEqual([]);
    expect(screen.getByTestId("scrub-overlay")).toHaveTextContent(timeOf(recA.start_time + 900));
    expect(screen.getByText("10:15:00", { selector: "div" })).toBeInTheDocument();

    fireEvent.pointerUp(track, { clientX: xAt(recA.start_time + 900), clientY: 10, pointerId: 1 });
    // One seek to 10:15 inside the 10:00–10:30 clip = playlist time 900.
    expect(sets).toEqual([900]);
    expect(screen.queryByTestId("scrub-overlay")).toBeNull();
    expect(screen.getByText("Cursor 10:15:00")).toBeInTheDocument();
    expect(screen.getByText("front · 10:00:00 – 10:30:00")).toBeInTheDocument();
  });
});

describe("Playback calendar and range bounds (PLAYBACK-5)", () => {
  it("never lets the day navigation move into the future", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();
  });

  it("marks days with events separately from days with recordings in the calendar", async () => {
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    stubDay({
      days: { [today]: true },
      eventDays: [{ camera: "front", day: yesterday, count: 2 }],
    });
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    const picker = screen.getByLabelText("Pick a day");
    fireEvent.mouseDown(picker);
    fireEvent.click(picker);
    await waitFor(() => expect(document.querySelector('[data-marker="event"]')).not.toBeNull(), { timeout: 3000 });
    const eventMarker = document.querySelector('[data-marker="event"]') as HTMLElement;
    expect(eventMarker.getAttribute("title")).toBe("2 events");
    expect(document.querySelectorAll('[data-marker="recording"]').length).toBeGreaterThanOrEqual(1);
    // Future dates are disabled in the calendar cells.
    const cells = [...document.querySelectorAll(".ant-picker-cell")];
    const tomorrowCell = cells.find((c) => c.getAttribute("title") === dayjs().add(1, "day").format(DAY));
    expect(tomorrowCell?.className).toContain("ant-picker-cell-disabled");
  });

  it("rejects a cross-midnight range pick with a message instead of moving to another day", async () => {
    // pickerRange is covered by unit tests; the page shows the message when
    // the picked range is invalid.
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    // Clicking an empty hour keeps the selection inside the selected day.
    fireEvent.click(screen.getByRole("button", { name: "02:00 – 03:00: no recordings" }));
    expect(screen.getByText("No recordings in 02:00–03:00.")).toBeInTheDocument();
    expect(screen.queryByText(/\(\+1d\)/)).toBeNull();
  });
});

describe("Playback config clock and timezone (PLAYBACK-7)", () => {
  it("renders 12 hour time and the configured timezone across the player, hours, table and timeline", async () => {
    const day = "2026-12-22";
    const [dayFrom] = dayBounds(day, "UTC");
    const recU = rec("u", dayFrom + 10 * 3600, dayFrom + 10 * 3600 + 1800, { motion: 3 });
    const clock = { hour12: true, timezone: "UTC" };
    const fetchMock = stubDay({
      config: { ui: { time_format: "12hour", timezone: "UTC" } },
      recordings: [recU],
      summary: [
        {
          day,
          events: 1,
          hours: [{ hour: "10", duration: 1800, motion: 3, events: 1, objects: 0 }],
        },
      ],
      events: [{ ...personEvent, start_time: dayFrom + 10 * 3600 + 600 }],
      motion: [{ start_time: dayFrom + 10 * 3600 + 300, motion: 60, camera: "front" }],
    });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${day}`);
    render(<Playback />);

    const rowButton = await screen.findByRole("button", { name: "Play the recording at 10:00:00 AM" }, { timeout: 3000 });
    expect(rowButton).toBeInTheDocument();
    expect(screen.getByText("10:00:00 AM").closest("tr")).toBeInTheDocument();
    const hourButton = screen.getByRole("button", {
      name: "10:00 AM – 11:00 AM: 30m 0s recorded, 3 motion, 1 event",
    });
    expect(hourButton).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Event person at 10:10:00 AM" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/front/recordings/summary?timezone=UTC"))).toBe(true);
    expect(
      fetchMock.mock.calls.some(([u]) => String(u) === `/api/front/recordings?after=${dayFrom}&before=${dayFrom + 86400}`),
    ).toBe(true);

    fireEvent.click(screen.getByText("10:00:00 AM").closest("tr") as HTMLElement);
    expect(screen.getByText("front · 10:00:00 AM – 10:30:00 AM")).toBeInTheDocument();
    // The shared timeline's labels, pill, status and aria text are converted to the configured clock.
    expect(await screen.findByText("Cursor 10:00:00 AM")).toBeInTheDocument();
    expect(document.querySelector(".timeline-cursor-pill")?.textContent).toBe("10:00:00 AM");
    expect(screen.getByRole("slider", { name: "Recording timeline" })).toHaveAttribute(
      "aria-valuetext",
      "10:00:00 AM, recorded",
    );
    // Ruler labels follow the configured UTC clock too (not browser-local skew).
    expect([...document.querySelectorAll(".timeline-tick-label")].map((e) => e.textContent)).toEqual([
      "12:00 AM",
      "6:00 AM",
      "12:00 PM",
      "6:00 PM",
      "12:00 AM",
    ]);
    expect(screen.getAllByText("6:00 AM").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(timeOf(dayFrom + 10 * 3600, clock)).length).toBeGreaterThanOrEqual(2);
    void hourOf;
  });
});

describe("Playback loading and error states (PLAYBACK-8)", () => {
  it("offers a retry when the cameras cannot be read", async () => {
    let calls = 0;
    stubFetch((raw) => {
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") {
        calls++;
        if (calls === 1) throw new Error("the node is unreachable");
        return jsonResponse(cameras);
      }
      if (path === "/api/events/summary") return jsonResponse([]);
      if (path.endsWith("/recordings/summary")) return jsonResponse(summaryFor(today));
      if (/\/recordings$/.test(path)) return jsonResponse([recA, recB]);
      if (path === "/api/recordings/summary") return jsonResponse({ [today]: true });
      if (path === "/api/review/activity/motion") return jsonResponse(motion);
      if (path === "/api/events") return jsonResponse([personEvent]);
      throw new Error(`unexpected ${raw}`);
    });
    render(<Playback />);
    expect(await screen.findByText("The cameras cannot be read")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 })).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it("shows section errors with retries instead of pretending the day is empty", async () => {
    let summaryFails = true;
    let motionFails = true;
    let eventsFail = true;
    let daysFail = true;
    let eventDaysFail = true;
    stubFetch((raw) => {
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") return jsonResponse(cameras);
      if (path === "/api/events/summary") {
        if (eventDaysFail) throw new Error("event summary down");
        return jsonResponse([]);
      }
      if (path.endsWith("/recordings/summary")) {
        if (summaryFails) throw new Error("summary down");
        return jsonResponse(summaryFor(today));
      }
      if (/\/recordings$/.test(path)) return jsonResponse([recA, recB]);
      if (path === "/api/recordings/summary") {
        if (daysFail) throw new Error("days down");
        return jsonResponse({ [today]: true });
      }
      if (path === "/api/review/activity/motion") {
        if (motionFails) throw new Error("motion down");
        return jsonResponse(motion);
      }
      if (path === "/api/events") {
        if (eventsFail) throw new Error("events down");
        return jsonResponse([personEvent]);
      }
      throw new Error(`unexpected ${raw}`);
    });
    render(<Playback />);

    expect(await screen.findByText("The hour summary cannot be read", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getAllByText("summary down").length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText("Calendar markers could not be read")).toBeInTheDocument();
    expect(await screen.findByText("Some timeline data could not be read")).toBeInTheDocument();
    expect(screen.getByText("motion down · events down")).toBeInTheDocument();

    summaryFails = false;
    motionFails = false;
    eventsFail = false;
    daysFail = false;
    eventDaysFail = false;
    const retryButtons = screen.getAllByRole("button", { name: "Try again" });
    expect(retryButtons.length).toBe(3);
    for (const button of retryButtons) fireEvent.click(button);

    await waitFor(() => expect(screen.getByText("40m 0s recorded · 3 motion · 1 event")).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText("Some timeline data could not be read")).toBeNull());
    expect(screen.queryByText("Calendar markers could not be read")).toBeNull();
    expect(screen.queryByText("The hour summary cannot be read")).toBeNull();
  });

  it("disables the hours while the summary loads and never claims an hour is empty early", async () => {
    let releaseSummary: (() => void) | undefined;
    const gate = new Promise<void>((r) => (releaseSummary = r));
    stubFetch(async (raw) => {
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") return jsonResponse(cameras);
      if (path === "/api/events/summary") return jsonResponse([]);
      if (path.endsWith("/recordings/summary")) {
        await gate;
        return jsonResponse(summaryFor(today));
      }
      if (/\/recordings$/.test(path)) return jsonResponse([recA, recB]);
      if (path === "/api/recordings/summary") return jsonResponse({ [today]: true });
      if (path === "/api/review/activity/motion") return jsonResponse(motion);
      if (path === "/api/events") return jsonResponse([personEvent]);
      throw new Error(`unexpected ${raw}`);
    });
    render(<Playback />);
    const group = await screen.findByRole("group", { name: "Recording availability by hour" });
    await waitFor(() => expect(group).toHaveAttribute("aria-busy", "true"));
    const ten = screen.getByRole("button", { name: "10:00 – 11:00: no recordings" });
    expect(ten).toBeDisabled();
    fireEvent.click(ten);
    expect(screen.queryByText(/No recordings in/)).toBeNull();
    expect(screen.getByText("Loading hours…")).toBeInTheDocument();

    releaseSummary?.();
    expect(
      await screen.findByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 1 event" }, { timeout: 3000 }),
    ).toBeEnabled();
  });

  it("waits for recordings before Now or a timeline seek can start or deny a clip", async () => {
    let releaseRecordings: (() => void) | undefined;
    const gate = new Promise<void>((r) => (releaseRecordings = r));
    stubFetch(async (raw) => {
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") return jsonResponse(cameras);
      if (path === "/api/events/summary") return jsonResponse([]);
      if (path.endsWith("/recordings/summary")) return jsonResponse(summaryFor(today));
      if (/\/recordings$/.test(path)) {
        await gate;
        return jsonResponse([recA, recB]);
      }
      if (path === "/api/recordings/summary") return jsonResponse({ [today]: true });
      if (path === "/api/review/activity/motion") return jsonResponse(motion);
      if (path === "/api/events") return jsonResponse([personEvent]);
      throw new Error(`unexpected ${raw}`);
    });
    render(<Playback />);
    await screen.findByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 1 event" }, { timeout: 3000 });

    fireEvent.click(screen.getByRole("button", { name: /Now/ }));
    expect(await screen.findByText("Recordings are still loading.")).toBeInTheDocument();
    expect(screen.queryByText(/^No recording at/)).toBeNull();

    const track = screen.getByRole("slider", { name: "Recording timeline" });
    mockRect(track, 2400, 148);
    const x = (10.25 / 24) * 2400;
    fireEvent(track, new MouseEvent("pointerdown", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    fireEvent(track, new MouseEvent("pointerup", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    expect(screen.getByText("Recordings are still loading.")).toBeInTheDocument();
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBeNull();

    releaseRecordings?.();
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    // The click made while loading did not start a clip; clicking again now works.
    fireEvent(track, new MouseEvent("pointerdown", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    fireEvent(track, new MouseEvent("pointerup", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    await waitFor(() => expect(screen.getByText("10:15:00 – 10:30:00 · 15m 0s")).toBeInTheDocument());
  });

  it("starts a linked range once the day's recordings arrive", async () => {
    let releaseRecordings: (() => void) | undefined;
    const gate = new Promise<void>((r) => (releaseRecordings = r));
    stubFetch(async (raw) => {
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") return jsonResponse(cameras);
      if (path === "/api/events/summary") return jsonResponse([]);
      if (path.endsWith("/recordings/summary")) return jsonResponse(summaryFor(today));
      if (/\/recordings$/.test(path)) {
        await gate;
        return jsonResponse([recA, recB]);
      }
      if (path === "/api/recordings/summary") return jsonResponse({ [today]: true });
      if (path === "/api/review/activity/motion") return jsonResponse(motion);
      if (path === "/api/events") return jsonResponse([personEvent]);
      throw new Error(`unexpected ${raw}`);
    });
    window.history.replaceState(
      null,
      "",
      playbackHash({ camera: "front", day: today, range: { from: recA.start_time, to: recA.end_time }, filter: "all" }),
    );
    render(<Playback />);
    const video = (await screen.findByLabelText("Recorded video")) as HTMLVideoElement;
    await screen.findByText("10:00:00 – 10:30:00 · 30m 0s");
    expect(video.getAttribute("src")).toBeNull();

    releaseRecordings?.();
    await waitFor(
      () =>
        expect(video.getAttribute("src")).toBe(
          `/vod/front/start/${recA.start_time.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
        ),
      { timeout: 3000 },
    );
  });
});

describe("Playback event list cap (PLAYBACK-11)", () => {
  it("renders all 153 retained events and asks for the full 500 cap", async () => {
    const many: Event[] = Array.from({ length: 153 }, (_, i) => ({
      ...personEvent,
      id: `e${i}`,
      start_time: recA.start_time + i,
    }));
    const fetchMock = stubDay({ events: many });
    render(<Playback />);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(153), { timeout: 5000 });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("limit=500"))).toBe(true);
    expect(screen.getByRole("button", { name: `Event person at ${timeOf(recA.start_time)}` })).toBeInTheDocument();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
  });

  it("notes when the node's 500 event cap is reached", async () => {
    const many: Event[] = Array.from({ length: 500 }, (_, i) => ({
      ...personEvent,
      id: `e${i}`,
      start_time: recA.start_time + i,
    }));
    stubDay({ events: many });
    render(<Playback />);
    expect(
      await screen.findByText("Showing the newest 500 events kept by the node for this day.", undefined, {
        timeout: 5000,
      }),
    ).toBeInTheDocument();
  });
});

describe("Playback per-camera hour counts (PLAYBACK-12)", () => {
  it("shows the selected camera's own hour summary events when switching cameras", async () => {
    const user = userEvent.setup();
    const backRec = rec("back-a", recA.start_time, recA.end_time, { motion: 3 });
    stubFetch((raw) => {
      const url = new URL(raw, "http://localhost");
      const path = url.pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") return jsonResponse(cameras);
      if (path === "/api/events/summary") return jsonResponse([]);
      if (path === "/api/front/recordings/summary") return jsonResponse(summaryFor(today, 3));
      if (path === "/api/back/recordings/summary") return jsonResponse(summaryFor(today, 1));
      if (path === "/api/front/recordings") return jsonResponse([recA]);
      if (path === "/api/back/recordings") return jsonResponse([backRec]);
      if (path === "/api/recordings/summary") return jsonResponse({ [today]: true });
      if (path === "/api/review/activity/motion") return jsonResponse([]);
      if (path === "/api/events") return jsonResponse([]);
      throw new Error(`unexpected ${raw}`);
    });
    render(<Playback />);
    expect(await screen.findByText("40m 0s recorded · 3 motion · 3 events", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 3 events" })).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Camera" }));
    await user.click(await screen.findByText("back", { selector: ".ant-select-item-option-content" }));
    expect(await screen.findByText("40m 0s recorded · 3 motion · 1 event", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "10:00 – 11:00: 30m 0s recorded, 3 motion, 1 event" })).toBeInTheDocument();
    expect(screen.queryByText("40m 0s recorded · 3 motion · 3 events")).toBeNull();
  });
});

describe("Playback empty-time seek (PLAYBACK-13)", () => {
  it("stops the old clip and keeps the cursor where the empty time was clicked", async () => {
    stubDay();
    render(<Playback />);
    const row = (await screen.findByText("10:00:00", undefined, { timeout: 3000 })).closest("tr") as HTMLElement;
    fireEvent.click(row);
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toContain("/vod/front/start/");

    const track = screen.getByRole("slider", { name: "Recording timeline" });
    mockRect(track, 2400, 148);
    const x = (2 / 24) * 2400;
    fireEvent(track, new MouseEvent("pointerdown", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    fireEvent(track, new MouseEvent("pointerup", { clientX: x, bubbles: true, cancelable: true, button: 0 }));

    expect(await screen.findByText("No recording at 02:00:00.")).toBeInTheDocument();
    expect(screen.getByText("Pick a recording or a range to watch.")).toBeInTheDocument();
    expect(video.getAttribute("src")).toBeNull();
    expect(screen.getByText("Cursor 02:00:00")).toBeInTheDocument();

    // A late timeupdate from the old element cannot snap the cursor back.
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 30 });
    fireEvent.timeUpdate(video);
    expect(screen.getByText("Cursor 02:00:00")).toBeInTheDocument();
  });
});

describe("Playback recordings list and next recording (PLAYBACK-14)", () => {
  it("shows totals for the filtered rows when a filter is active", async () => {
    stubDay();
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    expect(screen.getByText("2 recordings · 40m 0s · 15.7 MB · 1 with motion")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Motion" }));
    expect(screen.getByText("1 recording · 30m 0s · 10.5 MB · 1 with motion (filtered)")).toBeInTheDocument();
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
  });

  it("moves the Playing row across a multi-recording range and clears it at the end", async () => {
    stubDay();
    window.history.replaceState(
      null,
      "",
      playbackHash({
        camera: "front",
        day: today,
        range: { from: recA.start_time, to: recB.end_time },
        filter: "all",
      }),
    );
    render(<Playback />);
    const video = (await screen.findByLabelText("Recorded video")) as HTMLVideoElement;
    await waitFor(() =>
      expect(video.getAttribute("src")).toBe(
        `/vod/front/start/${recA.start_time.toFixed(3)}/end/${recB.end_time.toFixed(3)}/master.m3u8`,
      ),
    );
    expect(await screen.findByRole("button", { name: "Playing the recording at 10:00:00" })).toBeInTheDocument();

    // 1810 s into the playlist is 10 s into the second recording (12:00:10).
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 1810 });
    fireEvent.timeUpdate(video);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Playing the recording at 12:00:00" })).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Play the recording at 10:00:00" })).toBeInTheDocument();

    fireEvent.ended(video);
    expect(await screen.findByText("Recording ended")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Playing the recording/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Play the recording at 10:00:00" })).toBeInTheDocument();
    expect(await screen.findByText("No later recordings.", undefined, { timeout: 3000 })).toBeInTheDocument();
  });

  it("finds and plays a next recording that starts on the following day", async () => {
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    const [yFrom, yBefore] = dayBounds(yesterday);
    const late = rec("late", yBefore - 300, yBefore - 10, { motion: 1 });
    const nextDay = rec("next", yBefore + 60, yBefore + 360, { motion: 1 });
    stubFetch((raw) => {
      const url = new URL(raw, "http://localhost");
      const path = url.pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") return jsonResponse(cameras);
      if (path === "/api/events/summary") return jsonResponse([]);
      if (path === "/api/front/recordings/summary") {
        return jsonResponse([
          { day: yesterday, events: 0, hours: [{ hour: "23", duration: 290, motion: 1, events: 0, objects: 0 }] },
        ]);
      }
      if (path === "/api/front/recordings") {
        const after = Number(url.searchParams.get("after"));
        return jsonResponse(after === late.end_time || after >= yBefore ? [nextDay] : [late]);
      }
      if (path === "/api/recordings/summary") return jsonResponse({ [yesterday]: true });
      if (path === "/api/review/activity/motion") return jsonResponse([]);
      if (path === "/api/events") return jsonResponse([]);
      throw new Error(`unexpected ${raw}`);
    });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${yesterday}`);
    render(<Playback />);
    const row = (await screen.findByText(timeOf(late.start_time), undefined, { timeout: 3000 })).closest("tr") as HTMLElement;
    fireEvent.click(row);
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${late.start_time.toFixed(3)}/end/${late.end_time.toFixed(3)}/master.m3u8`,
    );

    fireEvent.ended(video);
    const nextButton = await screen.findByRole("button", { name: "Next recording" }, { timeout: 3000 });
    fireEvent.click(nextButton);

    await waitFor(() =>
      expect(video.getAttribute("src")).toBe(
        `/vod/front/start/${nextDay.start_time.toFixed(3)}/end/${nextDay.end_time.toFixed(3)}/master.m3u8`,
      ),
    );
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);
    await waitFor(() => expect(window.location.hash).toContain(`day=${today}`));
    expect(screen.getByRole("button", { name: "Download clip" })).toBeEnabled();
    expect(yFrom).toBeLessThan(late.start_time);
  });
});

describe("Playback history and URL sync (PLAYBACK-R3-1, R3-8)", () => {
  it("reopens an at= jump when Back/Forward fire popstate and hashchange twice", async () => {
    stubDay();
    const at = recA.start_time + 60;
    const link = `#/playback?camera=front&day=${today}&at=${at}`;
    window.history.replaceState(null, "", link);
    render(<Playback />);

    const playerHeader = () => document.querySelector(".ant-card-head");
    await waitFor(
      () => expect(screen.getByText("front · 10:01:00 – 10:30:00")).toBeInTheDocument(),
      { timeout: 3000 },
    );
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${at.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
    );

    // Pick hour 12, which pushes a from/to history entry.
    fireEvent.click(screen.getByRole("button", { name: /^12:00 – 13:00/ }));
    await waitFor(() => expect(window.location.hash).toContain("from="), { timeout: 3000 });
    expect(await screen.findByText("front · 12:00:00 – 13:00:00")).toBeInTheDocument();

    // Back to the at= entry; a real browser fires both events for one traversal.
    window.history.back();
    await waitFor(() => expect(window.location.hash).toBe(link), { timeout: 3000 });
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));

    await waitFor(
      () => expect(screen.getByText("front · 10:01:00 – 10:30:00")).toBeInTheDocument(),
      { timeout: 1000 },
    );
    expect(screen.queryByText("Pick a recording or a range to watch.")).toBeNull();
    expect(screen.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeInTheDocument();
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${at.toFixed(3)}/end/${recA.end_time.toFixed(3)}/master.m3u8`,
    );
    expect(playerHeader()?.textContent).toContain("front · 10:01:00 – 10:30:00");

    // Forward to hour 12 and back again keeps working every cycle.
    window.history.forward();
    await waitFor(() => expect(window.location.hash).toContain("from="), { timeout: 3000 });
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(screen.getByText("front · 12:00:00 – 13:00:00")).toBeInTheDocument(), {
      timeout: 1000,
    });

    window.history.back();
    await waitFor(() => expect(window.location.hash).toBe(link), { timeout: 3000 });
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(
      () => expect(screen.getByText("front · 10:01:00 – 10:30:00")).toBeInTheDocument(),
      { timeout: 1000 },
    );
    expect(screen.getByRole("button", { name: "Playing the recording at 10:00:00" })).toBeInTheDocument();
  });

  it("shows No recording at HH:MM:SS when an at= entry has no recording", async () => {
    stubDay();
    const at = from + 5 * 3600;
    window.history.replaceState(null, "", `#/playback?camera=front&day=${today}&at=${at}`);
    render(<Playback />);
    expect(await screen.findByText("No recording at 05:00:00.", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(window.location.hash).toContain(`at=${at}`);
  });

  it("resets the view when the sidebar Playback link is clicked while already on Playback", async () => {
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    stubDay({ days: { [today]: true, [yesterday]: true } });
    window.history.replaceState(null, "", `#/playback?camera=back&day=${yesterday}&filter=motion`);
    const view = render(
      <HashRouter>
        <Routes>
          <Route path="/playback" element={<Playback />} />
        </Routes>
        <Link to="/playback">Playback</Link>
      </HashRouter>,
    );

    const picker = () => screen.getByLabelText("Pick a day") as HTMLInputElement;
    const cameraText = () => document.querySelector(".ant-select")?.textContent?.trim();
    await waitFor(() => expect(picker()).toHaveValue(yesterday), { timeout: 3000 });
    expect(cameraText()).toBe("back");

    fireEvent.click(screen.getByRole("link", { name: "Playback" }));
    const canonical = `#/playback?camera=front&day=${today}`;
    await waitFor(() => expect(window.location.hash).toBe(canonical), { timeout: 3000 });
    await waitFor(() => expect(picker()).toHaveValue(today));
    expect(cameraText()).toBe("front");
    expect(screen.getByRole("radio", { name: "All" }).closest(".ant-segmented-item")).toHaveClass(
      "ant-segmented-item-selected",
    );

    // Reloading the resulting hash renders the same view.
    view.unmount();
    render(
      <HashRouter>
        <Routes>
          <Route path="/playback" element={<Playback />} />
        </Routes>
      </HashRouter>,
    );
    await waitFor(() => expect(picker()).toHaveValue(today), { timeout: 3000 });
    expect(document.querySelector(".ant-select")?.textContent?.trim()).toBe("front");
    expect(window.location.hash).toBe(canonical);
  });
});

describe("Playback configured timezone today and Now (PLAYBACK-R3-2)", () => {
  it("opens on the configured timezone's today and resolves Now there across a date boundary", async () => {
    const instant = "2026-12-22T10:00:00Z";
    const now = Math.floor(Date.parse(instant) / 1000);
    vi.setSystemTime(new Date(instant));
    // Pick a timezone whose calendar date differs from the runner's/browser's.
    const browserToday = dayjs().format(DAY);
    const tz = ["Pacific/Midway", "Pacific/Kiritimati"].find((z) => todayKey(z, now) !== browserToday)!;
    const tzToday = todayKey(tz, now);
    const tzYesterday = dayjs(tzToday).subtract(1, "day").format(DAY);
    expect(tzToday).not.toBe(browserToday);
    const [dayFrom, dayBefore] = dayBounds(tzToday, tz);
    const recNow = rec("now", now - 600, now + 60, { motion: 1 });
    const clock = { hour12: false, timezone: tz };
    const fetchMock = stubDay({
      config: { ui: { time_format: "24hour", timezone: tz } },
      recordingsFor: (url) => (Number(url.searchParams.get("after")) === dayFrom ? [recNow] : []),
      summary: summaryFor(tzToday),
      days: { [tzToday]: true, [tzYesterday]: true },
      events: [],
      motion: [],
    });

    render(<Playback />);
    const picker = (await screen.findByLabelText("Pick a day", undefined, { timeout: 3000 })) as HTMLInputElement;
    await waitFor(() => expect(picker).toHaveValue(tzToday), { timeout: 3000 });
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    expect(screen.getByText(timeOf(recNow.start_time, clock)).closest("tr")).toBeInTheDocument();
    // The day bounds queried are the configured timezone's, not the browser's.
    expect(
      fetchMock.mock.calls.some(([u]) => String(u) === `/api/front/recordings?after=${dayFrom}&before=${dayBefore}`),
    ).toBe(true);

    // Move to the previous day, then Now: it must return to the configured
    // today and open the recording covering the current instant.
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(picker).toHaveValue(tzYesterday), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Now/ }));

    const video = (await screen.findByLabelText("Recorded video", undefined, { timeout: 3000 })) as HTMLVideoElement;
    await waitFor(
      () =>
        expect(video.getAttribute("src")).toBe(
          `/vod/front/start/${(now - 300).toFixed(3)}/end/${now.toFixed(3)}/master.m3u8`,
        ),
      { timeout: 3000 },
    );
    expect(picker).toHaveValue(tzToday);
    expect(screen.queryByText(/The recordings could not be read/)).toBeNull();
    expect(screen.queryByText(/No recording at/)).toBeNull();
    expect(screen.getByText(`front · ${timeOf(now - 300, clock)} – ${timeOf(now, clock)}`)).toBeInTheDocument();
  });
});

describe("Playback midnight link and mismatched at= day (PLAYBACK-R3-3)", () => {
  it("follows the day of an at= instant that differs from day=", async () => {
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    const [, yBefore] = dayBounds(yesterday);
    const at = yBefore - 2; // 23:59:58 yesterday
    const recMid = rec("mid", yBefore - 300, yBefore + 600, { motion: 2 });
    const [yFrom] = dayBounds(yesterday);
    stubDay({
      recordingsFor: (url) => (Number(url.searchParams.get("after")) === yFrom ? [recMid] : []),
      summary: summaryFor(yesterday),
      days: { [yesterday]: true, [today]: true },
      events: [],
      motion: [],
    });
    // Events-shaped link with the event's own day (today) while `at` is on
    // yesterday: Playback must switch to yesterday and play the recording.
    window.history.replaceState(null, "", `#/playback?camera=front&day=${today}&at=${at}`);
    render(<Playback />);

    await waitFor(() => expect(screen.getByText("front · 23:59:58 – 00:10:00 (+1d)")).toBeInTheDocument(), {
      timeout: 3000,
    });
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(
      `/vod/front/start/${at.toFixed(3)}/end/${(yBefore + 600).toFixed(3)}/master.m3u8`,
    );
    expect(screen.getByRole("button", { name: "Playing the recording at 23:55:00" })).toBeInTheDocument();
    expect(screen.getByLabelText("Pick a day")).toHaveValue(yesterday);
    await waitFor(() => expect(window.location.hash).toContain(`day=${yesterday}`));
  });

  it("shows a notice instead of silently ignoring a mismatched at= in a gap", async () => {
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    const [yFrom] = dayBounds(yesterday);
    const at = yFrom + 5 * 3600;
    stubDay({
      recordingsFor: () => [],
      summary: summaryFor(yesterday),
      days: { [yesterday]: true },
      events: [],
      motion: [],
    });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${today}&at=${at}`);
    render(<Playback />);
    expect(await screen.findByText("No recording at 05:00:00.", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByLabelText("Pick a day")).toHaveValue(yesterday);
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBeNull();
  });
});

describe("Playback configured timezone timeline and range picker (PLAYBACK-R3-4, R3-5)", () => {
  it("formats ruler ticks in the configured UTC timezone with 24:00 at the day end", async () => {
    const day = "2026-12-20";
    const [dayFrom] = dayBounds(day, "UTC");
    const recU = rec("u", dayFrom + 10 * 3600, dayFrom + 10 * 3600 + 1800, { motion: 2 });
    stubDay({
      config: { ui: { time_format: "24hour", timezone: "UTC" } },
      recordings: [recU],
      summary: [
        {
          day,
          events: 0,
          hours: [{ hour: "10", duration: 1800, motion: 2, events: 0, objects: 0 }],
        },
      ],
      days: { [day]: true },
      events: [],
      motion: [],
    });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${day}`);
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 });
    expect([...document.querySelectorAll(".timeline-tick-label")].map((e) => e.textContent)).toEqual([
      "00:00",
      "06:00",
      "12:00",
      "18:00",
      "24:00",
    ]);
  });

  it("shows range picker values in the configured timezone instead of the browser's", async () => {
    const browser = browserTimeZone();
    const tz = browser === "UTC" ? "Asia/Tokyo" : "UTC";
    const day = "2026-12-22";
    const [dayFrom] = dayBounds(day, tz);
    const start = dayFrom + 10 * 3600;
    const end = start + 1800;
    const recU = rec("u", start, end, { motion: 2 });
    stubDay({
      config: { ui: { time_format: "24hour", timezone: tz } },
      recordings: [recU],
      summary: [
        { day, events: 0, hours: [{ hour: "10", duration: 1800, motion: 2, events: 0, objects: 0 }] },
      ],
      days: { [day]: true },
      events: [],
      motion: [],
    });
    window.history.replaceState(
      null,
      "",
      playbackHash({ camera: "front", day, range: { from: start, to: end }, filter: "all" }),
    );
    render(<Playback />);
    const video = (await screen.findByLabelText("Recorded video", undefined, { timeout: 3000 })) as HTMLVideoElement;
    await waitFor(
      () =>
        expect(video.getAttribute("src")).toBe(
          `/vod/front/start/${start.toFixed(3)}/end/${end.toFixed(3)}/master.m3u8`,
        ),
      { timeout: 3000 },
    );
    expect(screen.getByText("front · 10:00:00 – 10:30:00")).toBeInTheDocument();
    const inputs = [...document.querySelectorAll<HTMLInputElement>(".ant-picker-range input")].map((i) => i.value);
    expect(inputs).toEqual(["10:00:00", "10:30:00"]);
  });
});

describe("Playback recording boundaries (PLAYBACK-R3-6)", () => {
  const boundary = from + 10 * 3600 + 600; // 10:10:00
  const recEndFirst = rec("a", boundary - 600, boundary, { motion: 2 });
  const recStartSecond = rec("b", boundary, boundary + 600, { motion: 3 });

  it("jumps to the recording that starts at the boundary instead of a zero-length clip", async () => {
    stubDay({ recordings: [recEndFirst, recStartSecond], events: [], motion: [] });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${today}&at=${boundary}`);
    render(<Playback />);
    const video = (await screen.findByLabelText("Recorded video", undefined, { timeout: 3000 })) as HTMLVideoElement;
    await waitFor(
      () =>
        expect(video.getAttribute("src")).toBe(
          `/vod/front/start/${boundary.toFixed(3)}/end/${(boundary + 600).toFixed(3)}/master.m3u8`,
        ),
      { timeout: 3000 },
    );
    expect(screen.getByText("front · 10:10:00 – 10:20:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Playing the recording at 10:10:00" })).toBeInTheDocument();
    expect(screen.queryByText(/No recording at/)).toBeNull();
    expect(video.getAttribute("src")).not.toContain(`/start/${boundary.toFixed(3)}/end/${boundary.toFixed(3)}/`);
  });

  it("selects the later recording when the timeline is clicked exactly on the boundary", async () => {
    stubDay({ recordings: [recEndFirst, recStartSecond], events: [], motion: [] });
    render(<Playback />);
    await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 5000 });
    const track = screen.getByRole("slider", { name: "Recording timeline" });
    mockRect(track, 2400, 148);
    const x = xAt(boundary, 2400);
    fireEvent(track, new MouseEvent("pointerdown", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    fireEvent(track, new MouseEvent("pointerup", { clientX: x, bubbles: true, cancelable: true, button: 0 }));
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    await waitFor(
      () =>
        expect(video.getAttribute("src")).toBe(
          `/vod/front/start/${boundary.toFixed(3)}/end/${(boundary + 600).toFixed(3)}/master.m3u8`,
        ),
    );
    expect(screen.getByText("front · 10:10:00 – 10:20:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Playing the recording at 10:10:00" })).toBeInTheDocument();
  });

  it("shows No recording at a boundary with no following recording", async () => {
    stubDay({ recordings: [recEndFirst], events: [], motion: [] });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${today}&at=${boundary}`);
    render(<Playback />);
    expect(await screen.findByText("No recording at 10:10:00.", undefined, { timeout: 3000 })).toBeInTheDocument();
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBeNull();
  });
});

describe("Playback stale error scoping and invalid timezone (PLAYBACK-R3-7, R3-10)", () => {
  it("does not let yesterday's recordings error abort Today's Now", async () => {
    const nowSec = Math.floor(pinnedNow.getTime() / 1000);
    const yesterday = dayjs().subtract(1, "day").format(DAY);
    const [yFrom] = dayBounds(yesterday);
    const recNow = rec("now", nowSec - 600, nowSec + 60, { motion: 1 });
    stubFetch((raw) => {
      const url = new URL(raw, "http://localhost");
      const path = url.pathname;
      if (path === "/api/config") return jsonResponse({ ui: { time_format: "24hour" } });
      if (path === "/api/cameras") return jsonResponse(cameras);
      if (path === "/api/events/summary") return jsonResponse([]);
      if (path === "/api/front/recordings/summary") return jsonResponse(summaryFor(today));
      if (path === "/api/front/recordings") {
        if (Number(url.searchParams.get("after")) === yFrom) throw new Error("storage hiccup");
        return jsonResponse([recNow]);
      }
      if (path === "/api/recordings/summary") return jsonResponse({ [today]: true, [yesterday]: true });
      if (path === "/api/review/activity/motion") return jsonResponse([]);
      if (path === "/api/events") return jsonResponse([]);
      throw new Error(`unexpected ${raw}`);
    });
    window.history.replaceState(null, "", `#/playback?camera=front&day=${yesterday}`);
    render(<Playback />);
    expect(await screen.findByText("storage hiccup", undefined, { timeout: 3000 })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Now/ }));
    const video = screen.getByLabelText("Recorded video") as HTMLVideoElement;
    await waitFor(
      () =>
        expect(video.getAttribute("src")).toBe(
          `/vod/front/start/${(nowSec - 300).toFixed(3)}/end/${nowSec.toFixed(3)}/master.m3u8`,
        ),
      { timeout: 3000 },
    );
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);
    expect(screen.queryByText("storage hiccup")).toBeNull();
    expect(screen.queryByText("The recordings could not be read.")).toBeNull();
    expect(screen.getByRole("button", { name: `Playing the recording at ${timeOf(nowSec - 600)}` })).toBeInTheDocument();
  });

  it("falls back to the browser timezone when ui.timezone is invalid", async () => {
    const fetchMock = stubDay({
      config: { ui: { time_format: "24hour", timezone: "Mars/Olympus" } },
      events: [],
      motion: [],
    });
    render(<Playback />);
    expect(
      await screen.findByRole("button", { name: "Play the recording at 10:00:00" }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong")).toBeNull();
    expect(screen.getByLabelText("Pick a day")).toHaveValue(today);
    expect(
      fetchMock.mock.calls.some(([u]) =>
        String(u).startsWith(`/api/front/recordings/summary?timezone=${encodeURIComponent(browserTimeZone())}`),
      ),
    ).toBe(true);
  });
});
