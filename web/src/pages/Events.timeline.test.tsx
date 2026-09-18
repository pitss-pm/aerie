import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import dayjs from "dayjs";
import Events from "./Events";
import type { Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

const dayStart = dayjs().startOf("day").unix();
const at = (h: number, m: number, s = 0) => dayjs().startOf("day").add(h, "hour").add(m, "minute").add(s, "second").unix();
const DAY = 86400;
const WIDTH = 1000;
const xAt = (t: number) => ((t - dayStart) / DAY) * WIDTH;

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

function stubEventsApi(events: Event[] = [person, motion, car]) {
  return stubFetch((url) => {
    if (url === "/api/events?limit=20") return jsonResponse(events);
    if (url === "/api/config") return jsonResponse({});
    throw new Error(`unexpected request ${url}`);
  });
}

// listCalls counts the event list requests, ignoring the config read.
function listCalls(fetchMock: { mock: { calls: unknown[][] } }): number {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/events?")).length;
}

function mockRect(el: HTMLElement, width = WIDTH, height = 116) {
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

function rows(): string[] {
  return [...document.querySelectorAll(".ant-table-tbody tr.ant-table-row")].map((tr) => tr.textContent ?? "");
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Events shared timeline", () => {
  it("shows a compact day timeline with event spans, minimap and zoom without extra fetches", async () => {
    const fetchMock = stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });

    const track = screen.getByRole("slider", { name: "Events timeline" });
    expect(track).toBeInTheDocument();
    mockRect(track);
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    const personEl = document.querySelector('.review-marker[data-label="person"]') as HTMLElement;
    expect(personEl).toHaveAttribute("aria-label", "Event person at 03:15:00");
    expect(parseFloat(personEl.style.width)).toBeCloseTo((300 / DAY) * 100, 3);
    expect(document.querySelector('.review-marker[data-label="car"]')).toHaveAttribute("data-ongoing", "true");
    // Events has no motion endpoint here, so only the event legend is shown.
    const legend = document.querySelector(".timeline-legend") as HTMLElement;
    expect(within(legend).getByText("Event")).toBeInTheDocument();
    expect(document.querySelectorAll(".timeline-minimap-event")).toHaveLength(3);
    expect(screen.getByTestId("timeline-viewport")).toBeInTheDocument();
    // The timeline renders from the already-loaded list: still one request.
    expect(listCalls(fetchMock)).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("6h")).toBeInTheDocument();
    expect(screen.getByText("09:00 – 15:00")).toBeInTheDocument();
    // Events at 03:10-03:20 are outside 09:00-15:00; the ongoing car ends at
    // the end of the window in this fixture so it may still appear clipped.
    expect(document.querySelector('.review-marker[data-label="person"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(screen.getByText("24h")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    expect(listCalls(fetchMock)).toBe(1);
  });

  it("drags a time window on the timeline to filter the list by overlap, then clears it", async () => {
    const fetchMock = stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });

    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    // Live draft band shows while dragging.
    expect(document.querySelector(".review-selection")).toBeInTheDocument();
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });

    await waitFor(() => expect(rows()).toHaveLength(2), { timeout: 5000 });
    expect(rows().join(" ")).toContain("person");
    expect(rows().join(" ")).toContain("motion");
    expect(rows().join(" ")).not.toContain("garage");
    expect(rows().join(" ")).toContain("cam0");
    expect(screen.getByText("2 of 3 events")).toBeInTheDocument();
    expect(screen.getByText("03:00:00 – 03:30:00 · 30m 0s")).toBeInTheDocument();
    expect(document.querySelector(".review-selection")).toBeInTheDocument();
    // All day events stay highlighted on the timeline; the car is dimmed.
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    expect(document.querySelector('.review-marker[data-label="car"]')).toHaveAttribute("data-selected", "false");
    expect(document.querySelector('.review-marker[data-label="person"]')).toHaveAttribute("data-selected", "true");
    expect(listCalls(fetchMock)).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: /Clear selection/ }));
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });
    expect(screen.getByText("3 events")).toBeInTheDocument();
    expect(document.querySelector(".review-selection")).toBeNull();
    expect(listCalls(fetchMock)).toBe(1);
  });

  it("selects a bin on click and shows the empty window state when nothing overlaps", async () => {
    stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });
    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);

    // 03:15-03:20 overlaps the person event only.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 15)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 15)), clientY: 30, pointerId: 1 });
    await waitFor(() => expect(rows()).toHaveLength(1), { timeout: 5000 });
    expect(rows()[0]).toContain("person");
    expect(screen.getByText("1 of 3 events")).toBeInTheDocument();
    expect(screen.getByText("03:15:00 – 03:20:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("03:15:00", { selector: "div" })).toBeInTheDocument();

    // 01:00-01:05 overlaps nothing.
    fireEvent.pointerDown(track, { clientX: xAt(at(1, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(1, 0)), clientY: 30, pointerId: 1 });
    expect(await screen.findByText("No events in the selected time window.", undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("0 of 3 events")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all events" }));
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });
    expect(document.querySelector(".review-selection")).toBeNull();
  });

  it("opens the event detail drawer when an event span is clicked", async () => {
    stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });

    fireEvent.click(screen.getByRole("button", { name: "Event person at 03:15:00" }));
    await waitFor(() => expect(document.querySelector(".ant-drawer-open")).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(window.location.hash).toBe("#/events?event=ev-person"), { timeout: 5000 });
    const drawer = document.querySelector(".ant-drawer-open") as HTMLElement;
    expect(within(drawer).getAllByText("person").length).toBeGreaterThan(0);
    expect(within(drawer).getByAltText("Snapshot of person on cam0")).toBeInTheDocument();
    // Active event gets highlighted on the timeline while the drawer is open.
    expect(document.querySelector('.review-marker[data-label="person"]')).toHaveAttribute("data-active", "true");
  });

  it("selects, clears with Escape and restores the list using the keyboard", async () => {
    stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });
    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);
    track.focus();
    expect(track).toHaveAttribute("aria-valuemin", String(dayStart));
    expect(track).toHaveAttribute("aria-valuemax", String(dayStart + DAY));

    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuenow", String(dayStart + 300));
    expect(track).toHaveAttribute("aria-valuetext", "00:05:00");
    fireEvent.keyDown(track, { key: "Enter" });
    expect(await screen.findByText("No events in the selected time window.", undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("00:05:00 – 00:10:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("0 of 3 events")).toBeInTheDocument();

    fireEvent.keyDown(track, { key: "Escape" });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });
    expect(screen.getByText("3 events")).toBeInTheDocument();
    expect(document.querySelector(".review-selection")).toBeNull();
    expect(screen.getByText("00:05:00", { selector: "div" })).toBeInTheDocument();
  });

  it("keeps an ongoing event when the selected window starts after it began, and seeks from the minimap", async () => {
    stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });
    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);

    // The ongoing car started at 05:40 and overlaps a window at 05:41-05:46.
    fireEvent.pointerDown(track, { clientX: xAt(at(5, 41)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(5, 41)), clientY: 30, pointerId: 1 });
    await waitFor(() => expect(rows()).toHaveLength(1), { timeout: 5000 });
    expect(rows()[0]).toContain("cam1");
    expect(screen.getByText("05:40:00 – 05:45:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("1 of 3 events")).toBeInTheDocument();

    // Clicking the minimap at 03:15 selects the 03:15-03:20 bin instead.
    const minimap = screen.getByRole("slider", { name: "Timeline overview" });
    mockRect(minimap, WIDTH, 34);
    fireEvent.pointerDown(minimap, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 2, button: 0 });
    fireEvent.pointerUp(minimap, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 2 });
    await waitFor(() => expect(rows()).toHaveLength(1), { timeout: 5000 });
    expect(rows()[0]).toContain("person");
    expect(screen.getByText("03:15:00 – 03:20:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("03:15:00", { selector: "div" })).toBeInTheDocument();
    expect(document.querySelector(".timeline-minimap-selection")).toBeInTheDocument();
  });

  it("moves the timeline day without changing the list", async () => {
    const fetchMock = stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(3), { timeout: 5000 });
    const todayLabel = dayjs().format("ddd, MMM D, YYYY");
    expect(screen.getByText(todayLabel)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Previous timeline day" }));
    expect(screen.getByText(dayjs().subtract(1, "day").format("ddd, MMM D, YYYY"))).toBeInTheDocument();
    expect(document.querySelectorAll(".review-marker")).toHaveLength(0);
    expect(screen.getByText("No events on this day.")).toBeInTheDocument();
    expect(rows()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Next timeline day" }));
    expect(screen.getByText(todayLabel)).toBeInTheDocument();
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    expect(listCalls(fetchMock)).toBe(1);
  });
});
