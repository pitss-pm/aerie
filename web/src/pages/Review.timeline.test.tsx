import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import Review from "./Review";
import type { Camera, Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

const dayStart = dayjs().startOf("day").unix();
const at = (h: number, m: number, s = 0) => dayjs().startOf("day").add(h, "hour").add(m, "minute").add(s, "second").unix();
const DAY = 86400;
const WIDTH = 1000;
const xAt = (t: number) => ((t - dayStart) / DAY) * WIDTH;

const cameras: Camera[] = [
  { name: "cam0", running_here: true },
  { name: "cam1", running_here: true },
];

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

const bins = [
  { start_time: at(3, 10), motion: 60, camera: "cam0" },
  { start_time: at(5, 40), motion: 90, camera: "cam1" },
];

const CONFIG = { ui: { time_format: "24hour" }, cameras: {}, camera_groups: {}, zones: {} };
const today = dayjs().format("YYYY-MM-DD");

function renderDay() {
  window.history.replaceState(null, "", "/#/review?range=day&day=" + today);
  return render(<Review />);
}

function stubReviewApi() {
  return stubFetch((url, init) => {
    if (url === "/api/config") return jsonResponse(CONFIG);
    if (url === "/api/cameras") return jsonResponse(cameras);
    if (url === "/api/labels") return jsonResponse(["person", "car", "motion"]);
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
    if (url.startsWith("/api/review/activity/motion?")) return jsonResponse(bins);
    if (url.startsWith("/api/events?") && !init?.method) return jsonResponse([person, motion, car]);
    throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
  });
}

function mockRect(el: HTMLElement, width = WIDTH, height = 148) {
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

const cardIds = () =>
  screen
    .queryAllByRole("button", { name: / on cam\d at / })
    .map((el) => el.closest(".review-event-card")?.id)
    .filter(Boolean);

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Review shared timeline", () => {
  it("shows event spans across their duration, a minimap and zoom controls", async () => {
    stubReviewApi();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ }, { timeout: 5000 });

    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    mockRect(track);
    const minimap = screen.getByRole("slider", { name: "Timeline overview" });
    mockRect(minimap, WIDTH, 34);

    // Events are full spans coloured by label, not just start markers.
    const markers = document.querySelectorAll(".review-marker");
    expect(markers).toHaveLength(3);
    const personEl = document.querySelector('.review-marker[data-label="person"]') as HTMLElement;
    expect(parseFloat(personEl.style.left)).toBeCloseTo((3.25 / 24) * 100, 2);
    expect(parseFloat(personEl.style.width)).toBeCloseTo((300 / DAY) * 100, 3);
    expect(document.querySelector('.review-marker[data-label="car"]')).toHaveAttribute("data-ongoing", "true");

    // The minimap mirrors the day with event highlights and a viewport window.
    expect(document.querySelectorAll(".timeline-minimap-event")).toHaveLength(3);
    expect(screen.getByTestId("timeline-viewport")).toBeInTheDocument();

    // Zoom in twice to the one hour window around the playhead/day centre.
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("6h")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-bar")).toHaveLength(72);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-bar")).toHaveLength(12);
    expect(screen.getByText("11:30 – 12:30")).toBeInTheDocument();
    // Quarter-hour labels appear in the one hour view.
    expect(screen.getByText("11:45", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("12:15", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(screen.getByText("24h")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-bar")).toHaveLength(288);
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    // The Review page still filters, sorts and lists its cards.
    expect(cardIds()).toHaveLength(3);
  });

  it("jumps to an event card when its timeline span is clicked", async () => {
    stubReviewApi();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ }, { timeout: 5000 });

    fireEvent.click(screen.getByRole("button", { name: "Event car at 05:40:00" }));
    await waitFor(() =>
      expect(document.getElementById("review-event-ev-car")).toHaveAttribute("data-active", "true"),
    );
    expect(document.getElementById("review-event-ev-person")).toHaveAttribute("data-active", "false");
  });

  it("drags the handlebar to seek to a new bin and filters the cards", async () => {
    stubReviewApi();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ }, { timeout: 5000 });
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    mockRect(track);

    // Click the 03:10 bin first: selects 03:10–03:15 and places the playhead.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1, button: 0 });
    expect(screen.getAllByText("03:10 – 03:15").length).toBeGreaterThan(0);
    expect(cardIds()).toEqual(["review-event-ev-motion"]);
    expect(screen.getByText("03:10:00", { selector: "div" })).toBeInTheDocument();

    // Drag the handlebar from 03:10 to 03:15; the live label follows and the
    // release seeks to that bin, filtering to the person event.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 10)), clientY: 10, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 1 });
    expect(screen.getByText("03:15:00", { selector: "div" })).toBeInTheDocument();
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 1 });
    expect(screen.getAllByText("03:15 – 03:20").length).toBeGreaterThan(0);
    expect(cardIds()).toEqual(["review-event-ev-person"]);
    expect(document.querySelector(".review-selection")).toBeInTheDocument();
  });

  it("seeks to a bin by clicking the minimap", async () => {
    stubReviewApi();
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ }, { timeout: 5000 });
    const minimap = screen.getByRole("slider", { name: "Timeline overview" });
    mockRect(minimap, WIDTH, 34);

    fireEvent.pointerDown(minimap, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 2, button: 0 });
    fireEvent.pointerUp(minimap, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 2 });
    expect(screen.getAllByText("03:15 – 03:20").length).toBeGreaterThan(0);
    expect(cardIds()).toEqual(["review-event-ev-person"]);
    expect(screen.getByText("03:15:00", { selector: "div" })).toBeInTheDocument();

    // Clearing the chip restores every card.
    fireEvent.click(screen.getByLabelText("Clear time selection"));
    expect(cardIds()).toHaveLength(3);
  });

  it("keeps zoom, visible window and playhead across a rolling Last 24 Hours tick", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = Date.UTC(2026, 11, 22, 15, 30, 0) / 1000;
    vi.setSystemTime(base * 1000);
    const config = {
      ui: { time_format: "24hour", timezone: "UTC" },
      cameras: { cam0: { zones: { porch: {} } }, cam1: { zones: { drive: {} } } },
      camera_groups: {},
      zones: {},
    };
    const eventAt = (h: number, m: number) => Math.floor(Date.UTC(2026, 11, 22, h, m, 0) / 1000);
    const ev: Event = { ...person, start_time: eventAt(3, 15), end_time: eventAt(3, 20) };
    const binStart = Math.floor(eventAt(3, 10) / 300) * 300;
    const calls: string[] = [];
    stubFetch((url, init) => {
      calls.push(url);
      if (url === "/api/config") return jsonResponse(config);
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url === "/api/labels") return jsonResponse(["person", "car", "motion"]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/review/activity/motion?")) {
        return jsonResponse([{ start_time: binStart, motion: 60, camera: "cam0" }]);
      }
      if (url.startsWith("/api/events?") && !init?.method) return jsonResponse([ev]);
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    window.history.replaceState(null, "", "/#/review");
    render(<Review />);
    await screen.findByRole("button", { name: /person on cam0 at 03:15:00/ }, { timeout: 5000 });

    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    mockRect(track);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("03:00 – 04:00");
    fireEvent.focus(track);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuetext", "03:05");

    const callsBefore = calls.filter((u) => u.startsWith("/api/events?")).length;
    await act(async () => {
      vi.setSystemTime((base + 31) * 1000);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() =>
      expect(calls.filter((u) => u.startsWith("/api/events?")).length).toBeGreaterThan(callsBefore),
    );

    // The rolling refresh slid the window by 31 s: zoom, visible window and
    // the playhead stay where the user put them.
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("03:00 – 04:00");
    expect(track).toHaveAttribute("aria-valuetext", "03:05");
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
    const latestEvents = [...calls].reverse().find((u) => u.startsWith("/api/events?"))!;
    expect(new URLSearchParams(latestEvents.split("?")[1]).get("after")).toBe(String(base + 31 - 86400));
    expect(new URLSearchParams(latestEvents.split("?")[1]).get("before")).toBe(String(base + 31));

    // A real range change still resets zoom and playhead.
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(screen.getByText("24h")).toBeInTheDocument());
    expect(document.querySelector(".timeline-view-range")).toBeNull();
    expect(screen.queryByTestId("timeline-cursor")).toBeNull();
  });

  it("keeps the keyboard cursor and selection inside the zoomed window", async () => {
    stubFetch((url, init) => {
      if (url === "/api/config") return jsonResponse(CONFIG);
      if (url === "/api/cameras") return jsonResponse(cameras);
      if (url === "/api/labels") return jsonResponse(["person", "motion"]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse(bins);
      if (url.startsWith("/api/events?") && !init?.method) return jsonResponse([person, motion]);
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    renderDay();
    await screen.findByRole("button", { name: /person on cam0/ }, { timeout: 5000 });
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    mockRect(track);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("11:30 – 12:30");

    fireEvent.focus(track);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuenow", String(11 * 3600 + 35 * 60));
    expect(track).toHaveAttribute("aria-valuetext", "11:35");
    expect(screen.getByText("Cursor 11:35:00")).toBeInTheDocument();
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("11:35");
    expect(tip).toHaveTextContent("Enter selects 11:35 – 11:40");

    fireEvent.keyDown(track, { key: "Enter" });
    expect(screen.getAllByText("11:35 – 11:40").length).toBeGreaterThan(0);
    expect(screen.getByText("No events in the selected time range.")).toBeInTheDocument();
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("11:30 – 12:30");
  });
});
