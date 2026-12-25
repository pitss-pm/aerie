import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";
import Review from "./Review";
import type { Camera, Event } from "../types";
import {
  dayBounds,
  formatDayTitle,
  parseReviewConfig,
  playbackHashForEvent,
  previewClipUrl,
} from "../lib/review";
import type { MotionBin, ReviewConfigDoc } from "../lib/review";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

const today = dayjs().format("YYYY-MM-DD");
const dayStart = dayjs().startOf("day").unix();
const at = (h: number, m: number, s = 0) => dayjs().startOf("day").add(h, "hour").add(m, "minute").add(s, "second").unix();
const DAY = 86400;
const WIDTH = 1000;
// x position (in a 1000px track) of a time on the day.
const xAt = (t: number) => ((t - dayStart) / DAY) * WIDTH;

const cameras: Camera[] = [
  { name: "cam0", running_here: true },
  { name: "cam1", running_here: true },
];

const CONFIG_24H: ReviewConfigDoc = {
  ui: { time_format: "24hour" },
  cameras: { cam0: { zones: { porch: {} } }, cam1: { zones: { drive: {} } } },
  camera_groups: {},
  zones: {},
};

const TIMECONFIG_24H = parseReviewConfig(CONFIG_24H).time;

const person: Event = {
  id: "ev-person",
  camera: "cam0",
  label: "person",
  sub_label: "adult",
  start_time: at(3, 15),
  end_time: at(3, 20),
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: ["porch"],
  entered_zones: ["porch"],
  has_clip: true,
  has_snapshot: true,
};

const motion: Event = {
  id: "ev-motion",
  camera: "cam0",
  label: "motion",
  sub_label: null,
  start_time: at(3, 10),
  end_time: at(3, 12),
  score: 0.01,
  top_score: 0.03,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};

const car: Event = {
  id: "ev-car",
  camera: "cam1",
  label: "car",
  sub_label: null,
  start_time: at(5, 40),
  end_time: null,
  score: 0.7,
  top_score: 0.75,
  stationary: true,
  box: [0, 0, 10, 10],
  zones: ["drive"],
  entered_zones: ["drive"],
  has_clip: false,
  has_snapshot: false,
};

const bins: MotionBin[] = [
  { start_time: at(3, 10), motion: 60, camera: "cam0" },
  { start_time: at(5, 40), motion: 90, camera: "cam1" },
];

type ApiState = {
  events: Event[];
  motion?: MotionBin[];
  motion15?: MotionBin[];
  config?: ReviewConfigDoc;
  linked?: Record<string, Event>;
  previews?: (camera: string, start: number, end: number) => unknown[] | null;
  deleteStatus?: number;
  deleteMessage?: string;
  deleteFailIds?: string[];
  failEvents?: boolean;
};

function stubReviewApi(state: ApiState) {
  const fetchMock = stubFetch((url, init) => {
    if (url === "/api/config") return jsonResponse(state.config ?? CONFIG_24H);
    if (url === "/api/cameras") return jsonResponse(cameras);
    if (url === "/api/labels") return jsonResponse(["person", "car", "motion"]);
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [today]: true });
    if (url.startsWith("/api/preview/")) {
      const m = /^\/api\/preview\/([^/]+)\/start\/(\d+)\/end\/(\d+)/.exec(url);
      const res = state.previews && m ? state.previews(decodeURIComponent(m[1]), Number(m[2]), Number(m[3])) : null;
      if (!res || res.length === 0) return jsonResponse({ message: "No previews found." }, 404, "Not Found");
      return jsonResponse(res);
    }
    if (url.startsWith("/api/review/activity/motion?")) {
      const scale = new URLSearchParams(url.split("?")[1]).get("scale");
      if (scale === "15") return jsonResponse(state.motion15 ?? state.motion ?? bins);
      return jsonResponse(state.motion ?? bins);
    }
    if (url.startsWith("/api/events?") && !init?.method) {
      if (state.failEvents) return jsonResponse({ message: "events are down" }, 500, "Internal Server Error");
      return jsonResponse(state.events);
    }
    const getEvent = /^\/api\/events\/([^/?]+)$/.exec(url);
    if (getEvent && !init?.method) {
      const id = decodeURIComponent(getEvent[1]);
      const found = state.linked?.[id] ?? state.events.find((e) => e.id === id);
      if (found) return jsonResponse(found);
      return jsonResponse({ message: "Event not found." }, 404, "Not Found");
    }
    if (url.startsWith("/api/events/") && init?.method === "DELETE") {
      const id = decodeURIComponent(url.split("/")[3]);
      if (
        state.deleteFailIds?.includes(id) ||
        (state.deleteStatus && state.deleteStatus >= 400)
      ) {
        return jsonResponse(
          { message: state.deleteMessage ?? "delete failed" },
          state.deleteStatus ?? 500,
          "Internal Server Error",
        );
      }
      state.events = state.events.filter((e) => e.id !== id);
      return jsonResponse({ success: true });
    }
    throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
  });
  return fetchMock;
}

function stubMatchMedia(opts: { desktop?: boolean; hover?: boolean; reduced?: boolean } = {}) {
  const desktop = opts.desktop ?? true;
  const hover = opts.hover ?? true;
  const reduced = opts.reduced ?? false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width")
      ? desktop
      : query.includes("hover: hover")
        ? hover
        : query.includes("prefers-reduced-motion")
          ? reduced
          : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

// Most tests work on one explicit calendar day so timeline coordinates and
// hour groups are stable; the rolling Last 24 Hours default has its own tests.
function renderDay(day = today) {
  window.history.replaceState(null, "", "/#/review?range=day&day=" + day);
  return render(<Review />);
}

function mockTrackRect() {
  const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
  vi.spyOn(track, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: WIDTH,
    bottom: 200,
    width: WIDTH,
    height: 200,
    toJSON: () => ({}),
  } as DOMRect);
  return track;
}

const cardButtons = () => screen.queryAllByRole("button", { name: / on cam\d at / });
const cardIds = () =>
  cardButtons()
    .map((el) => el.closest(".review-event-card")?.id)
    .filter(Boolean);

beforeEach(() => {
  stubAntdEnvironment();
  stubMatchMedia();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  try {
    Reflect.deleteProperty(navigator, "clipboard");
  } catch {
    /* ignore */
  }
});

describe("Review timeline", () => {
  it("renders motion bars, event markers, hour ticks and event cards", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();

    expect(await screen.findByRole("button", { name: /person on cam0/ })).toBeInTheDocument();
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    expect(track).toBeInTheDocument();
    expect(track).toHaveAttribute("aria-valuemin", "0");
    expect(track).toHaveAttribute("aria-valuemax", String(DAY));
    // Narrow jsdom screens label every sixth hour.
    expect(screen.getByText("00:00", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("06:00", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("18:00", { selector: "span" })).toBeInTheDocument();

    // One marker per event, coloured and placed in lanes.
    const markers = document.querySelectorAll(".review-marker");
    expect(markers).toHaveLength(3);
    expect(document.querySelector('.review-marker[data-label="person"]')).toBeInTheDocument();
    // Event cards and count.
    expect(cardButtons()).toHaveLength(3);
    expect(screen.getByText("3 events")).toBeInTheDocument();
    expect(screen.getByText("03:00 – 04:00")).toBeInTheDocument();
    // Day view keeps its compact hour group heading and aria label.
    expect(screen.getByRole("group", { name: "Events from 03:00" })).toBeInTheDocument();
    // Cards show labels, zones, status, duration and score.
    const personCard = screen.getByRole("button", { name: /person on cam0/ });
    expect(within(personCard).getByText("person · adult")).toBeInTheDocument();
    expect(within(personCard).getByText("porch")).toBeInTheDocument();
    expect(within(personCard).getByText("Ended")).toBeInTheDocument();
    expect(within(personCard).getByText("5m 0s")).toBeInTheDocument();
    expect(within(personCard).getByText("score 92%")).toBeInTheDocument();
    const carCard = screen.getByRole("button", { name: /car on cam1/ });
    expect(within(carCard).getByText("Ongoing")).toBeInTheDocument();
    expect(within(carCard).getByText("stationary")).toBeInTheDocument();
    expect(within(carCard).getByText("drive")).toBeInTheDocument();
    // The car has no snapshot: a placeholder is shown instead of a broken image.
    expect(within(carCard).getByLabelText("No picture")).toBeInTheDocument();
    expect(within(personCard).queryByLabelText("No picture")).not.toBeInTheDocument();
  });

  it("shows a hover tooltip with time, motion and events, then hides it on leave", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    const track = mockTrackRect();

    // Over the 03:10 motion bin (motion bar area, not the marker lane).
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1 });
    let tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("03:10 – 03:15");
    expect(tip).toHaveTextContent("motion on cam0");
    expect(tip).toHaveTextContent("1 event starting in this bin");

    // Over a quiet part of the day.
    fireEvent.pointerMove(track, { clientX: xAt(at(12, 0)), clientY: 30, pointerId: 1 });
    tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("12:00 – 12:05");
    expect(tip).toHaveTextContent("no motion");
    expect(tip).toHaveTextContent("no events start in this bin");

    // Over the person marker in the marker lane.
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 15)), clientY: 100, pointerId: 1 });
    tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("person · adult · cam0");
    expect(tip).toHaveTextContent("Click to jump to the event");

    fireEvent.pointerLeave(track);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("drags to select a time range, filters the events and clears the selection", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    const track = mockTrackRect();

    // Drag from 03:00 to 03:30: keeps motion and person, hides the 05:40 car.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("03:00 – 03:30");
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });

    expect(cardIds()).toHaveLength(2);
    expect(cardIds()).not.toContain("review-event-ev-car");
    expect(screen.getByText("2 of 3 events")).toBeInTheDocument();
    expect(screen.getByText("03:00 – 03:30")).toBeInTheDocument();
    // Selection band and selection chip are both present.
    expect(document.querySelector(".review-selection")).toBeInTheDocument();
    expect(screen.getByLabelText("Clear time selection")).toBeInTheDocument();

    // The chip's close button clears the selection and restores every event.
    fireEvent.click(screen.getByLabelText("Clear time selection"));
    expect(cardIds()).toHaveLength(3);
    expect(screen.getByText("3 events")).toBeInTheDocument();
    expect(document.querySelector(".review-selection")).not.toBeInTheDocument();
  });

  it("clicks a motion bin to filter that 5 minute window", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    const track = mockTrackRect();

    // Click in the 03:10 bin without dragging.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1 });

    expect(screen.getByLabelText("Clear time selection")).toBeInTheDocument();
    expect(screen.getAllByText("03:10 – 03:15").length).toBeGreaterThan(0);
    // motion runs 03:10–03:12; person starts at 03:15, outside the half-open window.
    expect(cardIds()).toEqual(["review-event-ev-motion"]);
    expect(screen.getByText("1 of 3 events")).toBeInTheDocument();

    // Clicking a quiet bin before any event shows the filtered empty state.
    // (The ongoing car from 05:40 overlaps every later window.)
    fireEvent.pointerDown(track, { clientX: xAt(at(2, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(2, 0)), clientY: 30, pointerId: 1 });
    expect(screen.getAllByText("02:00 – 02:05").length).toBeGreaterThan(0);
    expect(screen.getByText("No events in the selected time range.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Clear selection" }));
    expect(cardIds()).toHaveLength(3);
  });

  it("clicks a timeline marker to jump to its event card, clearing an excluding selection", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    const track = mockTrackRect();

    // Select 03:00–03:30 first so the car marker is outside the selection.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    expect(cardIds()).toHaveLength(2);

    // Click the car marker (05:40, marker lane).
    fireEvent.pointerDown(track, { clientX: xAt(at(5, 40)), clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(5, 40)), clientY: 100, pointerId: 1 });

    // The excluding selection is cleared and the car card is highlighted.
    expect(cardIds()).toHaveLength(3);
    expect(screen.queryByText("03:00 – 03:30")).not.toBeInTheDocument();
    expect(document.getElementById("review-event-ev-car")).toHaveAttribute("data-active", "true");
    expect(document.getElementById("review-event-ev-person")).toHaveAttribute("data-active", "false");

    // Clicking a marker inside the current selection keeps the selection.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 15)), clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 15)), clientY: 100, pointerId: 1 });
    expect(screen.getByText("03:00 – 03:30")).toBeInTheDocument();
    expect(document.getElementById("review-event-ev-person")).toHaveAttribute("data-active", "true");
  });

  it("supports keyboard selection and clearing with focus and ARIA values", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    mockTrackRect();
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });

    fireEvent.focus(track);
    expect(track).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuenow", "300");
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuenow", "600");
    fireEvent.keyDown(track, { key: "ArrowRight", shiftKey: true });
    expect(track).toHaveAttribute("aria-valuenow", "4200");
    fireEvent.keyDown(track, { key: "Home" });
    expect(track).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(track, { key: "End" });
    expect(track).toHaveAttribute("aria-valuenow", String(DAY - 300));

    // Enter selects the bin at the cursor; 00:10 has no events.
    fireEvent.keyDown(track, { key: "Home" });
    fireEvent.keyDown(track, { key: "ArrowRight" });
    fireEvent.keyDown(track, { key: "ArrowRight" });
    fireEvent.keyDown(track, { key: "Enter" });
    expect(screen.getByText("00:10 – 00:15")).toBeInTheDocument();
    expect(screen.getByText("No events in the selected time range.")).toBeInTheDocument();
    // Escape clears the selection.
    fireEvent.keyDown(track, { key: "Escape" });
    expect(screen.queryByLabelText("Clear time selection")).not.toBeInTheDocument();
    expect(cardIds()).toHaveLength(3);

    // Enter near an event jumps to it instead of selecting.
    fireEvent.keyDown(track, { key: "Home" });
    for (let i = 0; i < 38; i++) fireEvent.keyDown(track, { key: "ArrowRight" });
    // cursor is 03:10, where the motion event starts.
    fireEvent.keyDown(track, { key: "Enter" });
    expect(document.getElementById("review-event-ev-motion")).toHaveAttribute("data-active", "true");
    expect(screen.queryByLabelText("Clear time selection")).not.toBeInTheDocument();
  });
});

describe("Review default window and day navigation", () => {
  it("defaults to the rolling Last 24 Hours window and resets back to it from a day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.UTC(2026, 11, 22, 12, 0, 0) / 1000;
    vi.setSystemTime(now * 1000);
    const config: ReviewConfigDoc = { ...CONFIG_24H, ui: { time_format: "24hour", timezone: "UTC" } };
    const fetchMock = stubReviewApi({ events: [person, motion, car], config });
    const user = userEvent.setup();
    render(<Review />);

    expect(await screen.findByRole("button", { name: /person on cam0/ })).toBeInTheDocument();
    expect(screen.getByText("Last 24 Hours")).toBeInTheDocument();
    let eventUrls = fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.startsWith("/api/events?"));
    let params = new URLSearchParams(eventUrls[0].split("?")[1]);
    expect(params.get("after")).toBe(String(now - DAY));
    expect(params.get("before")).toBe(String(now));
    expect(params.get("limit")).toBe("500");
    const motionUrls = fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.startsWith("/api/review/activity/motion?"));
    const motionParams = new URLSearchParams(motionUrls[0].split("?")[1]);
    expect(motionParams.get("after")).toBe(String(now - DAY));
    expect(motionParams.get("before")).toBe(String(now));

    // Choosing a day switches to that day's bounds and title.
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");
    expect(await screen.findByText(formatDayTitle(yesterday))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Today" })).toBeEnabled();
    await waitFor(() => {
      eventUrls = fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.startsWith("/api/events?"));
      params = new URLSearchParams(eventUrls[eventUrls.length - 1].split("?")[1]);
      const [from, before] = dayBounds(yesterday, "UTC");
      expect(params.get("after")).toBe(String(from));
      expect(params.get("before")).toBe(String(before));
    });
    // The address bar carries the day and range.
    expect(window.location.hash).toContain("range=day");
    expect(window.location.hash).toContain("day=" + yesterday);

    // Reset returns to the rolling Last 24 Hours window.
    await user.click(screen.getByRole("button", { name: "Reset to Last 24 Hours" }));
    expect(await screen.findByText("Last 24 Hours")).toBeInTheDocument();
    await waitFor(() => {
      eventUrls = fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.startsWith("/api/events?"));
      params = new URLSearchParams(eventUrls[eventUrls.length - 1].split("?")[1]);
      expect(params.get("after")).toBe(String(now - DAY));
      expect(params.get("before")).toBe(String(now));
    });
    expect(window.location.hash).not.toContain("range=day");
  });

  it("shows 12-hour times from a live-like config in cards, groups and the drawer", async () => {
    const config: ReviewConfigDoc = { ui: { time_format: "12hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    const utcPerson: Event = {
      ...person,
      start_time: Date.UTC(2026, 11, 22, 8, 45, 0) / 1000,
      end_time: Date.UTC(2026, 11, 22, 8, 46, 0) / 1000,
    };
    const fetchMock = stubReviewApi({ events: [utcPerson], config });
    window.history.replaceState(null, "", "/#/review?range=day&day=2026-12-22");
    render(<Review />);

    const card = await screen.findByRole("button", { name: "person on cam0 at 8:45:00 AM" });
    expect(card).toBeInTheDocument();
    expect(screen.getByText("8:00 AM – 9:00 AM")).toBeInTheDocument();
    expect(within(card).getByText("8:45:00 AM")).toBeInTheDocument();
    // The shared timeline uses the same configured 12-hour clock in its
    // ticks, marker labels, status, aria text and tooltips.
    expect(screen.getAllByText("12:00 PM", { selector: "span" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Event person at 8:45:00 AM" })).toBeInTheDocument();
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    fireEvent.focus(track);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuetext", "12:05 AM");
    expect(screen.getByText("Cursor 12:05:00 AM")).toBeInTheDocument();
    expect(screen.getByText("12:05:00 AM", { selector: "div" })).toBeInTheDocument();
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("12:05 AM");
    expect(tip).toHaveTextContent("Enter selects 12:05 AM – 12:10 AM");
    // Requests use the configured timezone for day bounds.
    const [from, before] = dayBounds("2026-12-22", "UTC");
    const eventUrl = fetchMock.mock.calls.map(([u]) => String(u)).find((u) => u.startsWith("/api/events?"))!;
    const params = new URLSearchParams(eventUrl.split("?")[1]);
    expect(params.get("after")).toBe(String(from));
    expect(params.get("before")).toBe(String(before));
    const daysUrl = fetchMock.mock.calls.map(([u]) => String(u)).find((u) => u.startsWith("/api/recordings/summary"))!;
    expect(daysUrl).toContain("timezone=UTC");

    await userEvent.setup().click(card);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Dec 22, 2026, 8:45:00 AM – Dec 22, 2026, 8:46:00 AM/)).toBeInTheDocument();
  });

  it("shows 24-hour times in the configured timezone in cards, groups and the drawer", async () => {
    const config: ReviewConfigDoc = { ui: { time_format: "24hour", timezone: "UTC" }, cameras: {}, camera_groups: {}, zones: {} };
    const utcPerson: Event = {
      ...person,
      start_time: Date.UTC(2026, 11, 22, 8, 45, 0) / 1000,
      end_time: Date.UTC(2026, 11, 22, 8, 46, 0) / 1000,
    };
    stubReviewApi({ events: [utcPerson], config });
    window.history.replaceState(null, "", "/#/review?range=day&day=2026-12-22");
    const user = userEvent.setup();
    render(<Review />);

    const card = await screen.findByRole("button", { name: "person on cam0 at 08:45:00" });
    expect(within(card).getByText("08:45:00")).toBeInTheDocument();
    expect(screen.getByText("08:00 – 09:00")).toBeInTheDocument();
    // Ticks stay on the configured UTC day instead of shifting to the
    // browser's timezone, and status/aria agree with the cards.
    for (const label of ["00:00", "06:00", "12:00", "18:00"]) {
      expect(screen.getByText(label, { selector: "span" })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Event person at 08:45:00" })).toBeInTheDocument();
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    fireEvent.focus(track);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuetext", "00:05");
    expect(screen.getByText("Cursor 00:05:00")).toBeInTheDocument();
    expect(screen.queryByText("05:30", { selector: "span" })).not.toBeInTheDocument();
    await user.click(card);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Dec 22, 2026, 08:45:00 – Dec 22, 2026, 08:46:00/)).toBeInTheDocument();
  });

  it("takes Today, Next day, the calendar and range=day from the configured timezone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // UTC is still Dec 22 19:00 while the browser's Asia/Kolkata is Dec 23 00:30.
    vi.setSystemTime(new Date("2026-12-22T19:00:00Z"));
    const config: ReviewConfigDoc = {
      ...CONFIG_24H,
      ui: { time_format: "24hour", timezone: "UTC" },
    };
    const fetchMock = stubReviewApi({ events: [], config });
    window.history.replaceState(null, "", "/#/review?range=day&day=2026-12-22");
    const user = userEvent.setup();
    render(<Review />);

    expect(await screen.findByText(formatDayTitle("2026-12-22"))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/events?"));
      expect(urls.length).toBeGreaterThan(0);
      const q = new URLSearchParams(urls[urls.length - 1].split("?")[1]);
      expect(q.get("after")).toBe(String(Date.UTC(2026, 11, 22) / 1000));
      expect(q.get("before")).toBe(String(Date.UTC(2026, 11, 23) / 1000));
    });

    // The calendar's today marker sits on the node's day (22), not the
    // browser's (23), and future days are disabled.
    const picker = screen.getByLabelText("Pick a day");
    fireEvent.mouseDown(picker);
    fireEvent.click(picker);
    await waitFor(() => expect(document.querySelector(".review-calendar-day--today")).toBeInTheDocument());
    const todayCell = document.querySelector(".review-calendar-day--today") as HTMLElement;
    expect(todayCell).toHaveAttribute("aria-current", "date");
    expect(todayCell.textContent).toBe("22");
    expect(todayCell.closest("td")).not.toHaveClass("ant-picker-cell-disabled");
    const dayCells = [...document.querySelectorAll(".ant-picker-dropdown .ant-picker-cell-in-view")];
    const cell23 = dayCells.find((td) => td.textContent === "23");
    expect(cell23).toHaveClass("ant-picker-cell-disabled");
    // The picker's own footer Today button (which used the browser date) is hidden.
    expect(document.querySelector(".ant-picker-dropdown .ant-picker-today-btn")).toBeNull();

    // Previous day, then Today returns to the configured timezone's day.
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    expect(await screen.findByText(formatDayTitle("2026-12-21"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next day" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(await screen.findByText(formatDayTitle("2026-12-22"))).toBeInTheDocument();
    expect(window.location.hash).toContain("range=day");
    expect(window.location.hash).toContain("day=2026-12-22");
  });

  it("clicks Yesterday in the header to load that day and moves the pressed state", async () => {
    const fetchMock = stubReviewApi({ events: [person] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");

    await userEvent.setup().click(screen.getByRole("button", { name: "Yesterday" }));

    expect(await screen.findByText(formatDayTitle(yesterday))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Yesterday" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/events?"));
      const q = new URLSearchParams(urls[urls.length - 1].split("?")[1]);
      const [from, before] = dayBounds(yesterday);
      expect(q.get("after")).toBe(String(from));
      expect(q.get("before")).toBe(String(before));
    });
    expect(window.location.hash).toContain("day=" + yesterday);
  });

  it("keeps Today on the node's date when the browser is ahead of the node timezone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // The browser (Asia/Kolkata) is on Dec 22 while Los Angeles is still Dec 21.
    vi.setSystemTime(new Date("2026-12-22T02:00:00Z"));
    const config: ReviewConfigDoc = {
      ...CONFIG_24H,
      ui: { time_format: "24hour", timezone: "America/Los_Angeles" },
    };
    const fetchMock = stubReviewApi({ events: [], config });
    window.history.replaceState(null, "", "/#/review?range=day&day=2026-12-22");
    const user = userEvent.setup();
    render(<Review />);

    expect(await screen.findByText(formatDayTitle("2026-12-22"))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled());
    const todayButton = screen.getByRole("button", { name: "Today" });
    expect(todayButton).toBeEnabled();

    const picker = screen.getByLabelText("Pick a day");
    fireEvent.mouseDown(picker);
    fireEvent.click(picker);
    await waitFor(() => expect(document.querySelector(".review-calendar-day--today")).toBeInTheDocument());
    expect(document.querySelector(".review-calendar-day--today")?.textContent).toBe("21");

    await user.click(todayButton);
    expect(await screen.findByText(formatDayTitle("2026-12-21"))).toBeInTheDocument();
    const [from, before] = dayBounds("2026-12-21", "America/Los_Angeles");
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/events?"));
      const q = new URLSearchParams(urls[urls.length - 1].split("?")[1]);
      expect(q.get("after")).toBe(String(from));
      expect(q.get("before")).toBe(String(before));
    });
  });

  it("defaults a day link without a day to today in the configured timezone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T19:00:00Z")); // UTC Dec 22, browser Dec 23
    const config: ReviewConfigDoc = {
      ...CONFIG_24H,
      ui: { time_format: "24hour", timezone: "UTC" },
    };
    const fetchMock = stubReviewApi({ events: [], config });
    window.history.replaceState(null, "", "/#/review?range=day");
    render(<Review />);
    expect(await screen.findByText(formatDayTitle("2026-12-22"))).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toContain("day=2026-12-22"));
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/events?"));
      const q = new URLSearchParams(urls[urls.length - 1].split("?")[1]);
      expect(q.get("after")).toBe(String(Date.UTC(2026, 11, 22) / 1000));
      expect(q.get("before")).toBe(String(Date.UTC(2026, 11, 23) / 1000));
    });
  });

  it("gives same-hour groups distinct day headings and aria labels in Last 24 Hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T15:30:31Z"));
    const config: ReviewConfigDoc = {
      ...CONFIG_24H,
      cameras: {},
      ui: { time_format: "24hour", timezone: "UTC" },
    };
    const utc = (d: number, h: number, m: number, s = 0) => Math.floor(Date.UTC(2026, 11, d, h, m, s) / 1000);
    const todayEv: Event = { ...person, id: "ev-today", start_time: utc(22, 15, 5), end_time: utc(22, 15, 40) };
    const yesterdayEv: Event = { ...person, id: "ev-yesterday", start_time: utc(21, 15, 40), end_time: utc(21, 16, 10) };
    stubReviewApi({ events: [yesterdayEv, todayEv], motion: [], config });
    render(<Review />);
    await screen.findByRole("button", { name: /person on cam0 at 15:05:00/ });

    // The header's quick days are a group too; keep only the event hour groups.
    const groups = screen.getAllByRole("group").filter((g) => g.getAttribute("aria-label")?.startsWith("Events from"));
    expect(groups).toHaveLength(2);
    const labels = groups.map((g) => g.getAttribute("aria-label"));
    const headings = groups.map((g) => g.querySelector("h5")?.textContent);
    expect(new Set(labels).size).toBe(2);
    expect(labels).toEqual(["Events from Today 15:00", "Events from Yesterday 15:00"]);
    expect(headings).toEqual(["Today 15:00 – 16:00", "Yesterday 15:00 – 16:00"]);
    expect(groups[0].textContent).toContain("2026-12-22");
    expect(groups[1].textContent).toContain("2026-12-21");
  });
});

describe("Review filters and navigation", () => {
  it("filters events by search text, shows the filter count and clears filters", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    expect(screen.getByText("Filters")).toBeInTheDocument();

    const search = screen.getByLabelText("Search events");
    fireEvent.change(search, { target: { value: "person" } });
    expect(cardIds()).toEqual(["review-event-ev-person"]);
    expect(screen.getByText("1 of 3 events")).toBeInTheDocument();
    expect(screen.getByText("1 filter active")).toBeInTheDocument();

    // Search matches camera names too.
    fireEvent.change(search, { target: { value: "cam1" } });
    expect(cardIds()).toEqual(["review-event-ev-car"]);
    // Search matches zones and sub-labels.
    fireEvent.change(search, { target: { value: "porch" } });
    expect(cardIds()).toEqual(["review-event-ev-person"]);
    fireEvent.change(search, { target: { value: "adult" } });
    expect(cardIds()).toEqual(["review-event-ev-person"]);
    // No match shows the filtered empty state with a clear button.
    fireEvent.change(search, { target: { value: "bicycle" } });
    expect(screen.getByText("No events on this day match the filters.")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: / on cam\d at / })).toHaveLength(0);

    await userEvent.setup().click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    expect(cardIds()).toHaveLength(3);
    expect(screen.getByText("Filters")).toBeInTheDocument();
    expect(screen.getByLabelText("Search events")).toHaveValue("");
  });

  it("filters by camera, label and zone selects and counts each filter", async () => {
    const fetchMock = stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });

    // Camera filter: pick cam1, which has only the car event.
    const cameraBox = screen.getByRole("combobox", { name: "Filter by camera" });
    fireEvent.mouseDown(cameraBox);
    const cam1Option = await screen.findByText("cam1", { selector: ".ant-select-item-option-content" });
    fireEvent.click(cam1Option);
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-car"]));
    expect(screen.getByText("1 of 3 events")).toBeInTheDocument();
    expect(screen.getByText("1 filter active")).toBeInTheDocument();

    // Label filter adds a second active filter; no event is both cam1 and person.
    const labelBox = screen.getByRole("combobox", { name: "Filter by label" });
    fireEvent.mouseDown(labelBox);
    const personOption = await screen.findByText("person", { selector: ".ant-select-item-option-content" });
    fireEvent.click(personOption);
    await waitFor(() => expect(screen.getByText("2 filters active")).toBeInTheDocument());
    expect(screen.queryAllByRole("button", { name: / on cam\d at / })).toHaveLength(0);

    // Clearing brings everything back.
    await userEvent.setup().click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    expect(cardIds()).toHaveLength(3);
    expect(screen.getByText("Filters")).toBeInTheDocument();

    // Zone filter narrows the list client-side so it can match both entered
    // zones and the zones an event is in; the API keeps its camera/label
    // filters and asks for the full 500 event limit instead.
    const zoneBox = screen.getByRole("combobox", { name: "Filter by zone" });
    fireEvent.mouseDown(zoneBox);
    const porchOption = await screen.findByText("porch", { selector: ".ant-select-item-option-content" });
    fireEvent.click(porchOption);
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-person"]));
    expect(screen.getByText("1 filter active")).toBeInTheDocument();
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url));
      expect(urls.some((u) => u.startsWith("/api/events?") && u.includes("zones="))).toBe(false);
      expect(urls.some((u) => u.startsWith("/api/events?") && u.includes("limit=500"))).toBe(true);
    });
  });

  it("offers configured zones, labels and camera groups from /api/config and matches zones-only events", async () => {
    const config: ReviewConfigDoc = {
      ui: { time_format: "24hour" },
      zones: { configzone: {} },
      camera_groups: { front: { cameras: ["cam0"] } },
      cameras: {
        cam0: {
          zones: { porch: {}, yard: {} },
          objects: { track: ["person", "dog"] },
          review: { alerts: { required_zones: ["gate"] } },
        },
        cam1: { zones: { drive: {} } },
      },
    };
    const driveOnly: Event = { ...car, zones: ["drive"], entered_zones: [] };
    stubReviewApi({ events: [person, motion, driveOnly], config });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });

    // A configured zone with zero events is still offered.
    const zoneBox = screen.getByRole("combobox", { name: "Filter by zone" });
    fireEvent.mouseDown(zoneBox);
    expect(await screen.findByText("configzone", { selector: ".ant-select-item-option-content" })).toBeInTheDocument();
    expect(screen.getByText("gate", { selector: ".ant-select-item-option-content" })).toBeInTheDocument();
    // Selecting drive matches the event whose zones list has drive even
    // though entered_zones is empty.
    fireEvent.click(screen.getByText("drive", { selector: ".ant-select-item-option-content" }));
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-car"]));
    expect(screen.getByText("1 of 3 events")).toBeInTheDocument();

    await userEvent.setup().click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    await waitFor(() => expect(cardIds()).toHaveLength(3));

    // A camera group narrows to that group's cameras.
    const groupBox = screen.getByRole("combobox", { name: "Filter by camera group" });
    fireEvent.mouseDown(groupBox);
    fireEvent.click(await screen.findByText("front (1)", { selector: ".ant-select-item-option-content" }));
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-person", "review-event-ev-motion"]));
    expect(screen.getByText("2 of 3 events")).toBeInTheDocument();
    expect(window.location.hash).toContain("group=front");
  });

  it("switches between card and compact list views and remembers the choice", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    const { unmount } = renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    expect(document.querySelector('[data-view="cards"]')).toBeInTheDocument();

    await user.click(screen.getByText("List"));
    expect(document.querySelector('[data-view="list"]')).toBeInTheDocument();
    expect(localStorage.getItem("aerie-review-view")).toBe("list");
    expect(cardButtons()).toHaveLength(3);

    unmount();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    expect(document.querySelector('[data-view="list"]')).toBeInTheDocument();
    await user.click(screen.getByText("Cards"));
    expect(document.querySelector('[data-view="cards"]')).toBeInTheDocument();
  });

  it("keeps showing events when motion cannot be read", async () => {
    stubFetch((url) => {
      if (url === "/api/config") return jsonResponse(CONFIG_24H);
      if (url === "/api/cameras") return jsonResponse([]);
      if (url === "/api/labels") return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/events?")) return jsonResponse([person]);
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse({ message: "motion is down" }, 500, "Internal Server Error");
      throw new Error(`unexpected request ${url}`);
    });
    renderDay();
    expect(await screen.findByText("The motion cannot be read")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /person on cam0/ })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: /Motion and events timeline/i })).toBeInTheDocument();
  });
});

describe("Review data limits, refresh and error states", () => {
  it("loads all 150 events with limit=500 instead of stopping at 100", async () => {
    const many: Event[] = Array.from({ length: 150 }, (_, i) => ({
      ...motion,
      id: `ev-${String(i).padStart(3, "0")}`,
      label: i % 2 === 0 ? "person" : "motion",
      start_time: dayStart + 60 * i,
      end_time: dayStart + 60 * i + 30,
    }));
    const fetchMock = stubReviewApi({ events: many });
    renderDay();

    await waitFor(() => expect(cardButtons()).toHaveLength(150));
    expect(screen.getByText("150 events")).toBeInTheDocument();
    expect(screen.queryByText(/newest 100/)).not.toBeInTheDocument();
    const eventUrl = fetchMock.mock.calls.map(([url]) => String(url)).find((u) => u.startsWith("/api/events?"))!;
    expect(eventUrl).toContain("limit=500");
  });

  it("shows the New Items To Review banner when new events arrive and loads them on click", async () => {
    const fetchMock = stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    expect(screen.queryByRole("button", { name: "View new review items" })).not.toBeInTheDocument();

    const fresh: Event = {
      ...motion,
      id: "ev-fresh",
      label: "person",
      start_time: at(4, 0),
      end_time: at(4, 1),
    };
    const callsBefore = fetchMock.mock.calls.length;
    // The next fetch (here triggered by Reload, as the poll would) has a new id.
    const state = { events: [person, motion, car] } as ApiState;
    state.events = [person, motion, car, fresh];
    // Point the current stub's state at the new list by swapping the fetch answer.
    void callsBefore;
    // Re-stub with the fresh list while keeping the component mounted.
    stubReviewApi(state);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Reload the day" }));
    await screen.findByRole("button", { name: /person on cam0 at 04:00:00/ });
    const banner = await screen.findByRole("button", { name: "View new review items" });
    expect(banner).toBeVisible();
    expect(banner).toHaveTextContent("New Items To Review");
    expect(screen.getByText("4 events")).toBeInTheDocument();

    await user.click(banner);
    await waitFor(() => expect(screen.queryByRole("button", { name: "View new review items" })).not.toBeInTheDocument());
    expect(cardButtons()).toHaveLength(4);
  });

  it("shows only the error and retry state, then skeletons and cards after retrying", async () => {
    let fail = true;
    let resolveEvents: ((r: Response) => void) | undefined;
    stubFetch((url) => {
      if (url === "/api/config") return jsonResponse(CONFIG_24H);
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url === "/api/labels") return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse([]);
      if (url.startsWith("/api/events?")) {
        if (fail) return jsonResponse({ message: "events are down" }, 500, "Internal Server Error");
        return new Promise<Response>((resolve) => {
          resolveEvents = resolve;
        });
      }
      throw new Error(`unexpected request ${url}`);
    });
    renderDay();
    expect(await screen.findByText("The events cannot be read")).toBeInTheDocument();
    expect(document.querySelectorAll(".ant-skeleton")).toHaveLength(0);
    expect(screen.queryByRole("status", { name: "Loading events" })).not.toBeInTheDocument();
    // Motion is empty, not an endless skeleton.
    expect(await screen.findByText("No motion was recorded on this day.")).toBeInTheDocument();

    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("status", { name: "Loading events" })).toBeInTheDocument();
    expect(document.querySelectorAll(".ant-skeleton").length).toBeGreaterThan(0);
    resolveEvents?.(jsonResponse([person]));
    expect(await screen.findByRole("button", { name: /person on cam0/ })).toBeInTheDocument();
    expect(screen.queryByText("The events cannot be read")).not.toBeInTheDocument();
  });
});

describe("Review event detail drawer", () => {
  async function openPerson() {
    const user = userEvent.setup();
    renderDay();
    await user.click(await screen.findByRole("button", { name: /person on cam0/ }));
    const dialog = await screen.findByRole("dialog");
    return { user, dialog };
  }

  it("shows snapshot, clip, metadata and download links in the drawer", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const { dialog } = await openPerson();
    const view = within(dialog);

    // Title and position among the chronological events.
    expect(view.getAllByText("cam0").length).toBeGreaterThan(0);
    expect(view.getAllByText("person · adult").length).toBeGreaterThan(0);
    expect(view.getByText("2 of 3")).toBeInTheDocument();

    const snapshot = view.getByAltText("Snapshot of person on cam0");
    expect(snapshot).toHaveAttribute("src", "/api/events/ev-person/snapshot.jpg");
    const clip = view.getByLabelText("Clip of person on cam0");
    expect(clip).toHaveAttribute("src", "/api/events/ev-person/clip.mp4");
    expect(clip).toHaveAttribute("poster", "/api/events/ev-person/snapshot.jpg");

    // Metadata.
    expect(view.getByText("Zones entered")).toBeInTheDocument();
    expect(view.getByText("porch")).toBeInTheDocument();
    expect(view.getByText("80% now, 92% at most")).toBeInTheDocument();
    expect(view.getAllByText("Ended").length).toBeGreaterThan(0);
    expect(view.getByText("5m 0s")).toBeInTheDocument();
    expect(view.getByText("ev-person")).toBeInTheDocument();

    // Download links point at the event files with a filename.
    const snapLink = view.getByRole("link", { name: "Download snapshot" });
    expect(snapLink).toHaveAttribute("href", "/api/events/ev-person/snapshot.jpg");
    expect(snapLink).toHaveAttribute("download", "cam0-ev-person-snapshot.jpg");
    const clipLink = view.getByRole("link", { name: "Download clip" });
    expect(clipLink).toHaveAttribute("href", "/api/events/ev-person/clip.mp4");
    expect(clipLink).toHaveAttribute("download", "cam0-ev-person-clip.mp4");
    expect(view.getByRole("button", { name: "Delete event" })).toBeInTheDocument();
  });

  it("offers the clip and download for has_clip=false events and reports real clip errors", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const { user, dialog } = await openPerson();

    // REVIEW-4: the live events report has_clip:false although the clip
    // endpoint answers 200, so the drawer always mounts the player and offers
    // the download; the video element itself decides whether the clip exists.
    await user.click(within(dialog).getByRole("button", { name: "Next event" }));
    await waitFor(() => expect(within(dialog).getByText("3 of 3")).toBeInTheDocument());
    const view = within(dialog);
    expect(view.getAllByText("Ongoing").length).toBeGreaterThan(0);
    expect(view.getByText("No snapshot was kept for this event.")).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Download snapshot" })).toBeDisabled();
    expect(view.queryByText("No clip was kept for this event.")).not.toBeInTheDocument();
    const carClip = view.getByLabelText("Clip of car on cam1");
    expect(carClip).toHaveAttribute("src", "/api/events/ev-car/clip.mp4");
    const carDownload = view.getByRole("link", { name: "Download clip" });
    expect(carDownload).toHaveAttribute("href", "/api/events/ev-car/clip.mp4");
    expect(view.getByRole("button", { name: "Next event" })).toBeDisabled();

    // A real clip failure (404/501) shows the honest unavailable state with retry.
    fireEvent.error(carClip);
    expect(await view.findByText("The clip cannot be played")).toBeInTheDocument();
    expect(view.getByText("The clip could not be loaded. Try again, or download it below.")).toBeInTheDocument();
    await user.click(view.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(view.queryByText("The clip cannot be played")).not.toBeInTheDocument());
    expect(view.getByLabelText("Clip of car on cam1")).toBeInTheDocument();

    // Previous goes back to person, then to the earliest event (motion).
    await user.click(view.getByRole("button", { name: "Previous event" }));
    await waitFor(() => expect(within(dialog).getByText("2 of 3")).toBeInTheDocument());
    await user.click(within(dialog).getByRole("button", { name: "Previous event" }));
    await waitFor(() => expect(within(dialog).getByText("1 of 3")).toBeInTheDocument());
    expect(within(dialog).getAllByText("motion").length).toBeGreaterThan(0);
    expect(within(dialog).getByRole("button", { name: "Previous event" })).toBeDisabled();
  });

  it("shows snapshot and clip failure states with retries", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const { dialog } = await openPerson();
    const view = within(dialog);

    fireEvent.error(view.getByLabelText("Clip of person on cam0"));
    expect(await view.findByText("The clip cannot be played")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(view.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(view.queryByText("The clip cannot be played")).not.toBeInTheDocument());
    expect(view.getByLabelText("Clip of person on cam0")).toBeInTheDocument();

    fireEvent.error(view.getByAltText("Snapshot of person on cam0"));
    expect(await view.findByText("No snapshot was kept for this event.")).toBeInTheDocument();
  });

  it("keeps the open drawer fresh when the event changes on reload", async () => {
    const state: ApiState = { events: [person, motion, car] };
    stubReviewApi(state);
    const { user, dialog } = await openPerson();
    expect(within(dialog).getByText("80% now, 92% at most")).toBeInTheDocument();
    expect(within(dialog).getAllByText("Ended").length).toBeGreaterThan(0);

    // The event becomes ongoing and its scores and zones change on the server.
    state.events = state.events.map((e) =>
      e.id === person.id
        ? { ...e, end_time: null, score: 0.5, top_score: 0.55, entered_zones: ["porch", "drive"] }
        : e,
    );
    await user.click(screen.getByRole("button", { name: "Reload the day" }));
    await waitFor(() => expect(within(dialog).getByText("50% now, 55% at most")).toBeInTheDocument());
    expect(within(dialog).getByText("Still going")).toBeInTheDocument();
    expect(within(dialog).getAllByText("Ongoing").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("drive")).toBeInTheDocument();
    expect(document.querySelector("#review-event-ev-person .ant-card")).toHaveTextContent("Ongoing");
  });

  it("opens a shared event link by id, fetching it when it is not in the list", async () => {
    const old: Event = {
      ...person,
      id: "ev-old",
      start_time: at(1, 0),
      end_time: at(1, 1),
      camera: "cam9",
    };
    stubReviewApi({ events: [person, motion, car], linked: { "ev-old": old } });
    window.history.replaceState(null, "", "/#/review?range=day&day=" + today + "&event=ev-old");
    render(<Review />);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("ev-old")).toBeInTheDocument();
    expect(within(dialog).getAllByText("cam9").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("1m 0s")).toBeInTheDocument();
    expect(window.location.hash).toContain("event=ev-old");
  });

  it("shows an honest error for a shared event link that no longer exists", async () => {
    stubReviewApi({ events: [person, motion, car] });
    window.history.replaceState(null, "", "/#/review?range=day&day=" + today + "&event=ev-missing");
    render(<Review />);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("The event cannot be read")).toBeInTheDocument();
    expect(within(dialog).getByText("Event not found.")).toBeInTheDocument();
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Close event details" }));
    await waitFor(() => expect(screen.queryByText("The event cannot be read")).not.toBeInTheDocument());
  });

  it("closes the drawer", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    renderDay();
    await user.click(await screen.findByRole("button", { name: /person on cam0/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByText("Delete event")).not.toBeInTheDocument());
  });

  it("deletes an event after confirmation and reloads the list", async () => {
    const state: ApiState = { events: [person, motion, car] };
    const fetchMock = stubReviewApi(state);
    const user = userEvent.setup();
    renderDay();
    await user.click(await screen.findByRole("button", { name: /person on cam0/ }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "Delete event" }));
    expect(await screen.findByText("Delete this event?")).toBeInTheDocument();
    expect(screen.getByText("Its recordings stay.")).toBeInTheDocument();

    // Refusing keeps the event.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cardIds()).toHaveLength(3);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Delete event" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/events/ev-person", { method: "DELETE" }),
    );
    await waitFor(() => {
      const gets = fetchMock.mock.calls.filter(([url, init]) => String(url).startsWith("/api/events?") && !init?.method);
      expect(gets.length).toBeGreaterThanOrEqual(2);
    });
    await waitFor(() => expect(screen.queryByText("Delete event")).not.toBeInTheDocument());
    await waitFor(() => expect(document.getElementById("review-event-ev-person")).toBeNull());
    expect(cardIds()).toHaveLength(2);
    expect(screen.getByText("2 events")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-marker")).toHaveLength(2);
  });

  it("shows the delete failure and keeps the drawer open", async () => {
    const state: ApiState = { events: [person, motion, car], deleteStatus: 500, deleteMessage: "delete failed" };
    stubReviewApi(state);
    const user = userEvent.setup();
    renderDay();
    await user.click(await screen.findByRole("button", { name: /person on cam0/ }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "Delete event" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByText("The event could not be deleted")).toBeInTheDocument();
    expect(within(dialog).getByText("delete failed")).toBeInTheDocument();
    // The drawer stays open on the same event and the card is still there.
    expect(within(dialog).getByText("2 of 3")).toBeInTheDocument();
    expect(cardIds()).toHaveLength(3);
  });

  it("links to Playback, copies the share link and handles arrow keys with focus restore", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderDay();
    const personCard = await screen.findByRole("button", { name: /person on cam0/ });

    // Focus the card and open with Enter (keyboard-only workflow).
    personCard.focus();
    fireEvent.keyDown(personCard, { key: "Enter" });
    const dialog = await screen.findByRole("dialog");
    const view = within(dialog);
    expect(view.getByText("2 of 3")).toBeInTheDocument();

    // Open in playback link carries the camera, day and start minus 4s padding.
    const playback = view.getByRole("link", { name: "Open in playback" });
    expect(playback).toHaveAttribute("href", playbackHashForEvent(person, TIMECONFIG_24H));
    expect(playback.getAttribute("href")).toContain("#/playback?");
    expect(playback.getAttribute("href")).toContain("camera=cam0");
    expect(playback.getAttribute("href")).toContain("day=" + today);
    expect(playback.getAttribute("href")).toContain("at=" + (person.start_time - 4));

    // Copy link writes the deep link with this event and reports success.
    await user.click(view.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String(writeText.mock.calls[0][0]);
    expect(copied).toContain("#/review?");
    expect(copied).toContain("event=ev-person");
    expect(await view.findByText("Link copied")).toBeInTheDocument();

    // Arrow keys move between events unless focus is in the video controls.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(within(dialog).getByText("3 of 3")).toBeInTheDocument());
    fireEvent.keyDown(view.getByLabelText("Clip of car on cam1"), { key: "ArrowLeft" });
    expect(within(dialog).getByText("3 of 3")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await waitFor(() => expect(within(dialog).getByText("2 of 3")).toBeInTheDocument());

    // Esc closes the drawer and focus returns to the card that opened it.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(personCard).toHaveFocus());
  });

  it("keeps the delete confirmation bound to its event when arrows are pressed", async () => {
    const state: ApiState = { events: [person, motion, car] };
    const fetchMock = stubReviewApi(state);
    const user = userEvent.setup();
    renderDay();
    await user.click(await screen.findByRole("button", { name: /person on cam0/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("2 of 3")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Delete event" }));
    expect(await screen.findByText("Delete this event?")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(within(dialog).getByText("2 of 3")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/events/ev-person", { method: "DELETE" }),
    );
    expect(fetchMock.mock.calls.some(([u, init]) => init?.method === "DELETE" && String(u).includes("ev-car"))).toBe(false);
  });

  it("closes the delete confirmation when the drawer moves to another event", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    renderDay();
    await user.click(await screen.findByRole("button", { name: /person on cam0/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete event" }));
    expect(await screen.findByText("Delete this event?")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Next event" }));
    await waitFor(() => expect(within(dialog).getByText("3 of 3")).toBeInTheDocument());
    await waitFor(() =>
      expect(document.querySelector(".ant-popconfirm:not(.ant-popover-hidden), .ant-popover:not(.ant-popover-hidden)")).toBeNull(),
    );
    // Navigation keys work again once the confirmation is gone.
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await waitFor(() => expect(within(dialog).getByText("2 of 3")).toBeInTheDocument());
  });

  it("fetches a deep-linked event even when the events list request fails", async () => {
    const old: Event = {
      ...person,
      id: "ev-old",
      camera: "cam9",
      start_time: at(1, 0),
      end_time: at(1, 1),
    };
    const state: ApiState = { events: [person, motion, car], linked: { "ev-old": old }, failEvents: true };
    const fetchMock = stubReviewApi(state);
    window.history.replaceState(null, "", "/#/review?range=day&day=" + today + "&event=ev-old");
    render(<Review />);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("ev-old")).toBeInTheDocument();
    expect(within(dialog).getAllByText("cam9").length).toBeGreaterThan(0);
    expect(within(dialog).queryByRole("status", { name: "Loading event" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/events/ev-old")).toBe(true);
    expect(screen.getByText("The events cannot be read")).toBeInTheDocument();

    // A missing event shows the honest event error with retry and close, not
    // an endless skeleton, even while the list endpoint is failing.
    cleanup();
    window.history.replaceState(null, "", "/#/review?range=day&day=" + today + "&event=ev-missing");
    stubReviewApi({ events: [person], failEvents: true });
    render(<Review />);
    const missing = await screen.findByRole("dialog");
    expect(await within(missing).findByText("The event cannot be read")).toBeInTheDocument();
    expect(within(missing).getByText("Event not found.")).toBeInTheDocument();
    expect(within(missing).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(missing).getByRole("button", { name: "Close event details" })).toBeInTheDocument();
    expect(within(missing).queryByRole("status", { name: "Loading event" })).not.toBeInTheDocument();
  });
});

describe("Review URL state", () => {
  it("initializes filters, day, search and the open event from the hash and syncs changes back", async () => {
    const fetchMock = stubReviewApi({ events: [person, motion, car] });
    window.history.replaceState(
      null,
      "",
      "/#/review?range=day&day=2026-12-21&cameras=cam0&labels=person&zones=porch&q=adult&event=ev-person",
    );
    render(<Review />);

    // The year/day in the URL selects the requested day bounds.
    const [from, before] = dayBounds("2026-12-21");
    await screen.findByRole("dialog");
    await waitFor(() => expect(screen.getByLabelText("Search events")).toHaveValue("adult"));
    expect(screen.getByText("4 filters active")).toBeInTheDocument();
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-person"]));
    const eventUrl = fetchMock.mock.calls.map(([url]) => String(url)).find((u) => u.startsWith("/api/events?"))!;
    expect(eventUrl).toContain(`after=${from}&before=${before}`);
    expect(eventUrl).toContain("cameras=cam0");
    expect(eventUrl).toContain("labels=person");
    expect(eventUrl).toContain("limit=500");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("ev-person")).toBeInTheDocument();

    // Changing the search updates the hash; closing removes the event.
    fireEvent.change(screen.getByLabelText("Search events"), { target: { value: "adult2" } });
    expect(screen.getByText("No events on this day match the filters.")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toContain("q=adult2"));
    fireEvent.change(screen.getByLabelText("Search events"), { target: { value: "adult" } });
    await userEvent.setup().click(within(dialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(window.location.hash).not.toContain("event="));
    expect(window.location.hash).toContain("cameras=cam0");
    expect(window.location.hash).toContain("labels=person");
    expect(window.location.hash).toContain("zones=porch");

    // Back/forward (a hashchange) restores another state.
    window.history.replaceState(null, "", "/#/review?range=day&day=" + today + "&cameras=cam1");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-car"]));
    expect(screen.getByLabelText("Search events")).toHaveValue("");
  });
});

describe("Review previews and gestures", () => {
  it("plays a muted clip preview after a 200ms hover, keeps one at a time, and stops on leave", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    const personCard = await screen.findByRole("button", { name: /person on cam0/ });
    const personEl = personCard.closest(".review-event-card")!;
    const motionEl = document.getElementById("review-event-ev-motion")!;

    fireEvent.pointerOver(personEl, { pointerType: "mouse" });
    expect(screen.queryByLabelText("Preview of person on cam0")).not.toBeInTheDocument();
    const video = (await screen.findByLabelText("Preview of person on cam0", {}, { timeout: 1500 })) as HTMLVideoElement;
    // The preview is a short clip from just before the event, not the event clip.
    expect(video).toHaveAttribute("src", previewClipUrl(person));
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    // The picture stays under the preview while it loads.
    expect(personEl.querySelector(".review-thumb img")).not.toBeNull();
    expect(personEl.querySelector(".review-thumb")).toHaveAttribute("data-previewing", "true");

    // Moving to another card replaces the first preview: only one plays.
    fireEvent.pointerOver(motionEl, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByLabelText("Preview of person on cam0")).not.toBeInTheDocument());
    const motionVideo = await screen.findByLabelText("Preview of motion on cam0", {}, { timeout: 1500 });
    expect(motionVideo).toHaveAttribute("src", previewClipUrl(motion));
    expect(screen.getAllByLabelText(/^Preview of /)).toHaveLength(1);
    // Card click still opens the drawer while previewing.
    fireEvent.pointerLeave(motionEl, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByLabelText("Preview of motion on cam0")).not.toBeInTheDocument());
  });

  it("keeps the thumbnail under the preview until the video plays, sped up to 2x", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    const personCard = await screen.findByRole("button", { name: /person on cam0/ });
    const personEl = personCard.closest(".review-event-card")!;
    fireEvent.pointerOver(personEl, { pointerType: "mouse" });
    const video = (await screen.findByLabelText("Preview of person on cam0", {}, { timeout: 1500 })) as HTMLVideoElement;

    expect(video).toHaveAttribute("data-playing", "false");
    expect(personEl.querySelector(".review-thumb img")).not.toBeNull();
    fireEvent.loadedMetadata(video);
    expect(video.playbackRate).toBe(2);
    fireEvent.playing(video);
    await waitFor(() => expect(video).toHaveAttribute("data-playing", "true"));
    expect(personEl.querySelector(".review-thumb img")).not.toBeNull();
  });

  it("keeps the picture when the preview clip fails", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    const personCard = await screen.findByRole("button", { name: /person on cam0/ });
    const personEl = personCard.closest(".review-event-card")!;
    fireEvent.pointerOver(personEl, { pointerType: "mouse" });
    const video = await screen.findByLabelText("Preview of person on cam0", {}, { timeout: 1500 });

    fireEvent.error(video);

    await waitFor(() => expect(screen.queryByLabelText("Preview of person on cam0")).not.toBeInTheDocument());
    expect(personEl.querySelector(".review-thumb img")).not.toBeNull();
    expect(personEl.querySelector(".review-thumb")).toHaveAttribute("data-previewing", "false");
  });

  it("does not autoplay previews when reduced motion is requested or on hover-less pointers", async () => {
    stubMatchMedia({ desktop: true, hover: false });
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    const personCard = await screen.findByRole("button", { name: /person on cam0/ });
    fireEvent.pointerOver(personCard.closest(".review-event-card")!, { pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 550));
    expect(screen.queryByLabelText("Preview of person on cam0")).not.toBeInTheDocument();
    cleanup();

    stubMatchMedia({ desktop: true, hover: true, reduced: true });
    window.history.replaceState(null, "", "/");
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    const again = await screen.findByRole("button", { name: /person on cam0/ });
    fireEvent.pointerOver(again.closest(".review-event-card")!, { pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 550));
    expect(screen.queryByLabelText("Preview of person on cam0")).not.toBeInTheDocument();
  });

  it("shows thumbnail loading, fallback icons and the clip badge even when has_clip is false", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    const personCard = await screen.findByRole("button", { name: /person on cam0/ });
    const personEl = personCard.closest(".review-event-card")!;
    const img = personEl.querySelector(".review-thumb img") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(personEl.querySelector(".review-thumb-loading")).not.toBeNull();
    fireEvent.load(img);
    await waitFor(() => expect(personEl.querySelector(".review-thumb-loading")).toBeNull());
    fireEvent.error(img);
    expect(await within(personCard).findByLabelText("No picture")).toBeInTheDocument();

    // Live-like event: has_clip false still shows the clip badge and download.
    const carEl = document.getElementById("review-event-ev-car")!;
    expect(carEl.querySelector(".review-thumb-badge")).not.toBeNull();
  });

  it("starts the inline preview with a right swipe on a touch screen", async () => {
    stubMatchMedia({ desktop: true, hover: false });
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    const personEl = document.getElementById("review-event-ev-person")!;
    fireEvent.pointerDown(personEl, { pointerType: "touch", clientX: 10, clientY: 20, pointerId: 3 });
    fireEvent.pointerUp(personEl, { pointerType: "touch", clientX: 90, clientY: 22, pointerId: 3 });
    expect(await screen.findByLabelText("Preview of person on cam0")).toBeInTheDocument();
  });
});

describe("Review multi-select and bulk actions", () => {
  it("selects with Ctrl/Meta-click, Ctrl+A and Escape, and disables unsupported actions honestly", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    const personCard = await screen.findByRole("button", { name: /person on cam0/ });
    const motionCard = screen.getByRole("button", { name: /motion on cam0/ });
    expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).not.toBeInTheDocument();

    fireEvent.click(personCard, { ctrlKey: true });
    fireEvent.click(motionCard, { metaKey: true });
    expect(await screen.findByText("2 selected")).toBeInTheDocument();
    expect(document.getElementById("review-event-ev-person")).toHaveAttribute("data-selected", "true");
    expect(personCard).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mark reviewed" })).toBeDisabled();

    // Ctrl+A selects every visible event, Escape clears it.
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(await screen.findByText("3 selected")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).not.toBeInTheDocument());

    // The checkbox toggles selection without opening the drawer; Unselect clears.
    fireEvent.click(screen.getByRole("button", { name: "Select car event on cam1" }));
    expect(await screen.findByText("1 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unselect" }));
    expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).not.toBeInTheDocument();
  });

  it("deletes selected events after confirmation, skipping on cancel", async () => {
    const state: ApiState = { events: [person, motion, car] };
    const fetchMock = stubReviewApi(state);
    const user = userEvent.setup();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    fireEvent.click(screen.getByRole("button", { name: "Select person event on cam0" }));
    fireEvent.click(screen.getByRole("button", { name: "Select motion event on cam0" }));
    expect(await screen.findByText("2 selected")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete selected" }));
    expect(await screen.findByText("Delete 2 selected events?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Delete selected" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => {
      const deletes = fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE").map(([url]) => String(url));
      expect(deletes).toEqual(["/api/events/ev-person", "/api/events/ev-motion"]);
    });
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-car"]));
    expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).not.toBeInTheDocument();
    expect(screen.getAllByText("1 event").length).toBeGreaterThan(0);
  });

  it("keeps failed events selected and reports which bulk deletes failed", async () => {
    const state: ApiState = { events: [person, motion, car], deleteFailIds: ["ev-motion"], deleteMessage: "delete failed" };
    stubReviewApi(state);
    const user = userEvent.setup();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    fireEvent.click(screen.getByRole("button", { name: "Select person event on cam0" }));
    fireEvent.click(screen.getByRole("button", { name: "Select motion event on cam0" }));
    await user.click(screen.getByRole("button", { name: "Delete selected" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Some events could not be deleted")).toBeInTheDocument();
    expect(screen.getByText(/ev-motion: delete failed/)).toBeInTheDocument();
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-car", "review-event-ev-motion"]));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deselect motion event on cam0" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Review Motion mode", () => {
  async function openMotion() {
    const user = userEvent.setup();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    const seg = screen.getByRole("radiogroup", { name: "Review mode" });
    fireEvent.click(within(seg).getByText("Motion"));
    return user;
  }

  it("renders per-camera preview tiles with honest No Preview Found and No motion data found states", async () => {
    const state: ApiState = { events: [person, motion, car] };
    const fetchMock = stubReviewApi(state);
    await openMotion();

    await waitFor(() => expect(document.querySelectorAll(".review-motion-tile")).toHaveLength(2));
    expect(await screen.findAllByText("No Preview Found")).toHaveLength(2);
    expect(document.querySelector('.review-motion-tile[data-camera="cam0"]')).toBeInTheDocument();
    expect(document.querySelector('.review-motion-tile[data-camera="cam1"]')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/preview/cam0/start/"))).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/review/activity/motion?") && String(url).includes("scale=15"))).toBe(true);

    // A preview entry renders a video tile (the playlist is requested).
    cleanup();
    window.history.replaceState(null, "", "/");
    const state2: ApiState = {
      events: [person, motion, car],
      previews: (camera) =>
        camera === "cam0" ? [{ camera: "cam0", src: "/vod/cam0/start/1/end/2/master.m3u8" }] : null,
    };
    const fetchMock2 = stubFetch((url, init) => {
      if (url.startsWith("/vod/")) return jsonResponse(["#EXTM3U"]);
      if (url === "/api/config") return jsonResponse(CONFIG_24H);
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url === "/api/labels") return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/preview/")) {
        const m = /^\/api\/preview\/([^/]+)\//.exec(url);
        const res = state2.previews!(decodeURIComponent(m![1]), 0, 0);
        if (!res) return jsonResponse({ message: "No previews found." }, 404, "Not Found");
        return jsonResponse(res);
      }
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse(bins);
      if (url.startsWith("/api/events?") && !init?.method) return jsonResponse(state2.events);
      throw new Error(`unexpected request ${url}`);
    });
    void fetchMock2;
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Review mode" })).getByText("Motion"));
    expect(await screen.findByLabelText("Preview of cam0")).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll(".review-motion-tile")).toHaveLength(2));

    // Zero motion bins shows the empty state.
    cleanup();
    window.history.replaceState(null, "", "/");
    stubReviewApi({ events: [person], motion: [], motion15: [] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Review mode" })).getByText("Motion"));
    expect(await screen.findByText("No motion data found.")).toBeInTheDocument();
  });

  it("seeks, steps through motion, changes rate, toggles Motion only and opens playback", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = await openMotion();
    await waitFor(() => expect(document.querySelectorAll(".review-motion-tile")).toHaveLength(2));

    // Seek with the range input to 03:00; next/previous motion update the time.
    const slider = screen.getByLabelText("Seek motion time") as HTMLInputElement;
    fireEvent.change(slider, { target: { value: String(at(3, 0)) } });
    const controls = document.querySelector(".review-motion-controls")!;
    await waitFor(() => expect(controls.textContent).toContain("03:00"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Next motion" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "Previous motion" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Next motion" }));
    await waitFor(() => expect(controls.textContent).toContain("03:10"));
    // Previous is for earlier motion; at the first bin there is none until we move on.
    expect(screen.getByRole("button", { name: "Previous motion" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Next motion" }));
    await waitFor(() => expect(controls.textContent).toContain("05:40"));
    expect(screen.getByRole("button", { name: "Previous motion" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Previous motion" }));
    await waitFor(() => expect(controls.textContent).toContain("03:10"));

    // Play/pause toggles; rate options include 4x/8x/12x/16x.
    fireEvent.click(screen.getByRole("button", { name: "Play motion" }));
    expect(screen.getByRole("button", { name: "Pause motion" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause motion" }));
    expect(screen.getByRole("button", { name: "Play motion" })).toBeInTheDocument();
    const speed = screen.getByRole("radiogroup", { name: "Motion playback speed" });
    expect(within(speed).getByText("4×")).toBeInTheDocument();
    expect(within(speed).getByText("16×")).toBeInTheDocument();
    fireEvent.click(within(speed).getByText("16×"));
    await waitFor(() => expect(speed.querySelector(".ant-segmented-item-selected")?.textContent).toContain("16×"));

    // Motion only keeps cameras with motion in the current 30s segment.
    fireEvent.click(screen.getByRole("switch", { name: "Motion only" }));
    await waitFor(() => expect(document.querySelectorAll(".review-motion-tile")).toHaveLength(1));
    expect(document.querySelector('.review-motion-tile[data-camera="cam0"]')).toBeInTheDocument();

    // Clicking a tile opens Playback for that camera and time.
    const open = screen.getByRole("button", { name: /Open cam0 in playback at 03:10/ });
    fireEvent.click(open);
    expect(window.location.hash).toContain("#/playback?");
    expect(window.location.hash).toContain("camera=cam0");
    expect(window.location.hash).toContain("at=" + at(3, 10));
  });

  it("keeps the motion playhead across a rolling tick and resets it on a day change", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = Date.UTC(2026, 11, 22, 15, 30, 0) / 1000;
    vi.setSystemTime(base * 1000);
    const config: ReviewConfigDoc = {
      ...CONFIG_24H,
      cameras: {},
      ui: { time_format: "24hour", timezone: "UTC" },
    };
    const bin = { start_time: Math.floor(Date.UTC(2026, 11, 22, 3, 10, 0) / 1000 / 300) * 300, motion: 60, camera: "cam0" };
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/config") return jsonResponse(config);
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url === "/api/labels") return jsonResponse(["person", "motion"]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse([bin]);
      if (url.startsWith("/api/events?") && !init?.method) return jsonResponse([]);
      if (url.startsWith("/api/preview/")) return jsonResponse({ message: "No previews found." }, 404, "Not Found");
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    window.history.replaceState(null, "", "/#/review");
    render(<Review />);
    const mode = await screen.findByRole("radiogroup", { name: "Review mode" });
    fireEvent.click(within(mode).getByText("Motion"));
    const seek = await screen.findByLabelText("Seek motion time");
    fireEvent.change(seek, { target: { value: String(Date.UTC(2026, 11, 22, 3, 0, 0) / 1000) } });
    await waitFor(() => expect(document.querySelector(".review-motion-controls")?.textContent).toContain("03:00"));
    const callsBefore = fetchMock.mock.calls.filter(([u]) => String(u).startsWith("/api/events?")).length;

    await act(async () => {
      vi.setSystemTime((base + 31) * 1000);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u).startsWith("/api/events?")).length).toBeGreaterThan(
        callsBefore,
      ),
    );
    expect(document.querySelector(".review-motion-controls")?.textContent).toContain("03:00");

    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() =>
      expect(document.querySelector(".review-motion-controls")?.textContent).toContain("23:59"),
    );
  });
});

describe("Review on a phone", () => {
  it("keeps filters in a bottom sheet so search, the timeline and cards stay above the fold", async () => {
    stubMatchMedia({ desktop: false, hover: false });
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/#/review?range=day&day=" + today);
    render(<Review />);
    await screen.findByRole("button", { name: /person on cam0/ });

    // Search and the Filters button are visible; the selects live in the sheet.
    expect(screen.getByLabelText("Search events")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Filter by camera" })).not.toBeInTheDocument();
    const filtersButton = screen.getByRole("button", { name: "Filters" });
    expect(filtersButton).toBeVisible();
    expect(screen.queryByLabelText("Clear time selection")).not.toBeInTheDocument();

    await user.click(filtersButton);
    const sheet = await screen.findByRole("dialog");
    const view = within(sheet);
    expect(view.getByText("Filters")).toBeInTheDocument();
    const cameraBox = view.getByRole("combobox", { name: "Filter by camera" });
    fireEvent.mouseDown(cameraBox);
    fireEvent.click(await screen.findByText("cam1", { selector: ".ant-select-item-option-content" }));
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-car"]));
    // The compact row shows the active count; Done closes the sheet.
    expect(screen.getByRole("button", { name: "Filters, 1 filter active" })).toBeVisible();
    await user.click(view.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("1 filter active")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    await waitFor(() => expect(cardIds()).toHaveLength(3));
  });
});

describe("Review accessibility details", () => {
  it("labels recorded days in the calendar and announces count and filter changes", async () => {
    stubReviewApi({ events: [person, motion, car] });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ });

    // The count and active-filter text are polite live regions.
    expect(screen.getByText("3 events")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText("Filters").closest(".ant-tag")).toHaveAttribute("aria-live", "polite");

    // Opening the calendar shows an accessible "recordings available" mark.
    const picker = screen.getByLabelText("Pick a day");
    fireEvent.mouseDown(picker);
    fireEvent.click(picker);
    expect(await screen.findByLabelText(`Recordings available on ${today}`)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search events"), { target: { value: "cam1" } });
    await waitFor(() => expect(screen.getByText("1 of 3 events")).toHaveAttribute("aria-live", "polite"));
    expect(screen.getByLabelText("1 filter active").closest(".ant-tag")).toHaveAttribute("aria-live", "polite");
  });

  it("opens a card with Space, ignores arrows while typing, closes with Esc and restores focus", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    renderDay();
    const motionCard = await screen.findByRole("button", { name: /motion on cam0/ });
    motionCard.focus();
    fireEvent.keyDown(motionCard, { key: " " });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 of 3")).toBeInTheDocument();

    // Arrows navigate, but not while typing in an input.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(within(dialog).getByText("2 of 3")).toBeInTheDocument());
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(within(dialog).getByText("2 of 3")).toBeInTheDocument();
    input.remove();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(motionCard).toHaveFocus());
  });
});
