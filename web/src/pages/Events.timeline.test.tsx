import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import dayjs from "dayjs";
import Events from "./Events";
import type { Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { dayBoundsFor, dateTimeOf, timeOf } from "./events/format";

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

// stubEventsApi answers like the Go node: server-side filters (cameras,
// labels, zones, sub-labels, time bounds), sort, offset/limit and
// X-Total-Count. The timeline day query asks after/before too, so it gets the
// whole day while the table gets only its requested page.
function stubEventsApi(
  events: Event[] = [person, motion, car],
  options: { ui?: Record<string, string>; extraEvents?: Record<string, Event> } = {},
) {
  const list = [...events];
  return stubFetch((url) => {
    if (url === "/api/config") return jsonResponse({ ui: options.ui ?? {} });
    if (/^\/api\/events\/[^/?]+$/.test(url)) {
      const id = decodeURIComponent(url.split("/").pop() ?? "");
      const found = list.find((e) => e.id === id) ?? options.extraEvents?.[id];
      if (!found) return jsonResponse({ message: "Event not found." }, 404, "Not Found");
      return jsonResponse(found);
    }
    if (url.startsWith("/api/events?")) {
      const p = new URL(url, "http://localhost").searchParams;
      const split = (v: string | null) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);
      const cameras = split(p.get("cameras"));
      const labels = split(p.get("labels"));
      const zones = split(p.get("zones"));
      const subLabels = split(p.get("sub_labels"));
      const after = Number(p.get("after") ?? 0);
      const before = Number(p.get("before") ?? 0);
      const minScore = p.get("min_score") === null ? undefined : Number(p.get("min_score"));
      const maxScore = p.get("max_score") === null ? undefined : Number(p.get("max_score"));
      let out = list.filter(
        (e) =>
          (cameras.length === 0 || cameras.includes(e.camera)) &&
          (labels.length === 0 || labels.includes(e.label)) &&
          (zones.length === 0 || zones.some((z) => e.entered_zones.includes(z))) &&
          (subLabels.length === 0 || (!!e.sub_label && subLabels.includes(e.sub_label))) &&
          (!(after > 0) || e.start_time >= after) &&
          (!(before > 0) || e.start_time <= before) &&
          (minScore === undefined || e.top_score >= minScore) &&
          (maxScore === undefined || e.top_score <= maxScore),
      );
      const [field, orderRaw] = (p.get("sort") ?? "time:desc").split(":");
      const order = orderRaw === "asc" ? 1 : -1;
      const primary = (a: Event, b: Event): number => {
        if (field === "score") return a.top_score - b.top_score;
        if (field === "camera") return a.camera.localeCompare(b.camera);
        if (field === "label") return a.label.localeCompare(b.label);
        return a.start_time - b.start_time;
      };
      out = [...out].sort((a, b) => {
        const pr = primary(a, b);
        return pr !== 0 ? pr * order : b.start_time - a.start_time;
      });
      const total = out.length;
      const offset = Math.max(0, Number(p.get("offset") ?? 0) || 0);
      const limit = Math.max(1, Number(p.get("limit") ?? 100) || 100);
      return jsonResponse(out.slice(offset, offset + limit), 200, "OK", { "X-Total-Count": String(total) });
    }
    throw new Error(`unexpected request ${url}`);
  });
}

function requested(fetchMock: { mock: { calls: unknown[][] } }): string[] {
  return fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/api/events"));
}

// pageRequests counts the table's own list requests, ignoring the timeline's
// whole-day fetch and the newest-event probes.
function pageRequests(fetchMock: { mock: { calls: unknown[][] } }): string[] {
  return requested(fetchMock).filter((url) => !url.includes("limit=100"));
}

function timelineRequests(fetchMock: { mock: { calls: unknown[][] } }): string[] {
  return requested(fetchMock).filter((url) => url.includes("limit=100"));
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

async function waitForRows(count: number) {
  await waitFor(() => expect(rows()).toHaveLength(count), { timeout: 5000 });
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
  it("shows a compact day timeline with event spans, minimap and zoom, fed by the whole day", async () => {
    const fetchMock = stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitForRows(3);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });

    const track = screen.getByRole("slider", { name: "Events timeline" });
    expect(track).toBeInTheDocument();
    mockRect(track);
    const personEl = document.querySelector('.review-marker[data-label="person"]') as HTMLElement;
    expect(personEl).toHaveAttribute("aria-label", "Event person at 03:15:00");
    expect(parseFloat(personEl.style.width)).toBeCloseTo((300 / DAY) * 100, 3);
    expect(document.querySelector('.review-marker[data-label="car"]')).toHaveAttribute("data-ongoing", "true");
    // Events has no motion endpoint here, so only the event legend is shown.
    const legend = document.querySelector(".timeline-legend") as HTMLElement;
    expect(within(legend).getByText("Event")).toBeInTheDocument();
    expect(document.querySelectorAll(".timeline-minimap-event")).toHaveLength(3);
    expect(screen.getByTestId("timeline-viewport")).toBeInTheDocument();
    // The table asks for one page; the timeline asks for the whole day.
    expect(pageRequests(fetchMock)).toEqual(["/api/events?limit=20"]);
    const dayReqs = timelineRequests(fetchMock);
    expect(dayReqs).toHaveLength(1);
    const dayReq = new URL(dayReqs[0], "http://localhost");
    expect(dayReq.searchParams.get("after")).toBe(String(dayStart));
    expect(dayReq.searchParams.get("before")).toBe(String(dayStart + DAY - 1));
    expect(dayReq.searchParams.get("limit")).toBe("100");

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("6h")).toBeInTheDocument();
    expect(screen.getByText("09:00 – 15:00")).toBeInTheDocument();
    // Events at 03:10-03:20 are outside 09:00-15:00; the ongoing car ends at
    // the end of the window in this fixture so it may still appear clipped.
    expect(document.querySelector('.review-marker[data-label="person"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(screen.getByText("24h")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    expect(pageRequests(fetchMock)).toHaveLength(1);
    expect(timelineRequests(fetchMock)).toHaveLength(1);
  });

  it("drags a time window on the timeline to filter the list on the server, then clears it", async () => {
    const fetchMock = stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitForRows(3);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });

    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    // Live draft band shows while dragging.
    expect(document.querySelector(".review-selection")).toBeInTheDocument();
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });

    await waitForRows(2);
    expect(rows().join(" ")).toContain("person");
    expect(rows().join(" ")).toContain("motion");
    expect(rows().join(" ")).not.toContain("garage");
    expect(rows().join(" ")).toContain("cam0");
    expect(screen.getByText("2 events", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("03:00:00 – 03:30:00 · 30m 0s")).toBeInTheDocument();
    expect(document.querySelector(".review-selection")).toBeInTheDocument();
    // All day events stay highlighted on the timeline; the car is dimmed.
    expect(document.querySelectorAll(".review-marker")).toHaveLength(3);
    expect(document.querySelector('.review-marker[data-label="car"]')).toHaveAttribute("data-selected", "false");
    expect(document.querySelector('.review-marker[data-label="person"]')).toHaveAttribute("data-selected", "true");
    // The time window is a real server filter: after/before go to the API.
    const windowReq = pageRequests(fetchMock).at(-1)!;
    const windowParams = new URL(windowReq, "http://localhost").searchParams;
    expect(windowParams.get("after")).toBe(String(at(3, 0)));
    expect(windowParams.get("before")).toBe(String(at(3, 30)));

    fireEvent.click(screen.getByRole("button", { name: /Clear selection/ }));
    await waitForRows(3);
    expect(screen.getByText("3 events", { exact: true })).toBeInTheDocument();
    expect(document.querySelector(".review-selection")).toBeNull();
    expect(pageRequests(fetchMock).at(-1)).toBe("/api/events?limit=20");
  });

  it("selects a bin on click and shows the empty window state when nothing matches", async () => {
    const fetchMock = stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitForRows(3);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });
    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);

    // 03:15-03:20 overlaps the person event only.
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 15)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 15)), clientY: 30, pointerId: 1 });
    await waitForRows(1);
    expect(rows()[0]).toContain("person");
    expect(screen.getByText("1 event", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("03:15:00 – 03:20:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("03:15:00", { selector: "div" })).toBeInTheDocument();

    // 01:00-01:05 matches nothing.
    fireEvent.pointerDown(track, { clientX: xAt(at(1, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(1, 0)), clientY: 30, pointerId: 1 });
    expect(await screen.findByText("No events in the selected time window.", undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("0 events", { exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all events" }));
    await waitForRows(3);
    expect(document.querySelector(".review-selection")).toBeNull();
    expect(pageRequests(fetchMock).at(-1)).toBe("/api/events?limit=20");
  });

  it("opens the event detail drawer when an event span is clicked", async () => {
    stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitForRows(3);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });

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
    await waitForRows(3);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });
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
    expect(screen.getByText("0 events", { exact: true })).toBeInTheDocument();

    fireEvent.keyDown(track, { key: "Escape" });
    await waitForRows(3);
    expect(screen.getByText("3 events", { exact: true })).toBeInTheDocument();
    expect(document.querySelector(".review-selection")).toBeNull();
    expect(screen.getByText("00:05:00", { selector: "div" })).toBeInTheDocument();
  });

  it("keeps an ongoing event when the selected bin covers its start, and seeks from the minimap", async () => {
    stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitForRows(3);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });
    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);

    // The bin at 05:41 is 05:40-05:45, which covers the ongoing car's start.
    fireEvent.pointerDown(track, { clientX: xAt(at(5, 41)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(5, 41)), clientY: 30, pointerId: 1 });
    await waitForRows(1);
    expect(rows()[0]).toContain("cam1");
    expect(screen.getByText("05:40:00 – 05:45:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("1 event", { exact: true })).toBeInTheDocument();

    // Clicking the minimap at 03:15 selects the 03:15-03:20 bin instead.
    const minimap = screen.getByRole("slider", { name: "Timeline overview" });
    mockRect(minimap, WIDTH, 34);
    fireEvent.pointerDown(minimap, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 2, button: 0 });
    fireEvent.pointerUp(minimap, { clientX: xAt(at(3, 15)), clientY: 10, pointerId: 2 });
    await waitForRows(1);
    expect(rows()[0]).toContain("person");
    expect(screen.getByText("03:15:00 – 03:20:00 · 5m 0s")).toBeInTheDocument();
    expect(screen.getByText("03:15:00", { selector: "div" })).toBeInTheDocument();
    expect(document.querySelector(".timeline-minimap-selection")).toBeInTheDocument();
  });

  it("moves the timeline day and fetches that day's events without changing the list page", async () => {
    const fetchMock = stubEventsApi();
    render(<Events />);
    await screen.findByText("person", undefined, { timeout: 5000 });
    await waitForRows(3);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });
    const todayLabel = dayjs().format("ddd, MMM D, YYYY");
    expect(screen.getByText(todayLabel)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Previous timeline day" }));
    expect(screen.getByText(dayjs().subtract(1, "day").format("ddd, MMM D, YYYY"))).toBeInTheDocument();
    // Yesterday's whole-day query has no events, so the message is now honest.
    await waitFor(() => expect(screen.getByText("No events on this day.")).toBeInTheDocument(), { timeout: 5000 });
    expect(document.querySelectorAll(".review-marker")).toHaveLength(0);
    expect(rows()).toHaveLength(3);
    const yesterdayReq = new URL(timelineRequests(fetchMock).at(-1)!, "http://localhost");
    expect(yesterdayReq.searchParams.get("after")).toBe(String(dayStart - DAY));
    expect(yesterdayReq.searchParams.get("before")).toBe(String(dayStart - 1));

    fireEvent.click(screen.getByRole("button", { name: "Next timeline day" }));
    expect(screen.getByText(todayLabel)).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(3), { timeout: 5000 });
    expect(pageRequests(fetchMock)).toEqual(["/api/events?limit=20"]);
  });

  it("loads events from another page for the timeline day instead of claiming the day is empty", async () => {
    const yesterdayStart = dayStart - DAY;
    const today: Event[] = Array.from({ length: 20 }, (_, i) => ({
      ...person,
      id: `today-${i}`,
      label: i === 0 ? "person" : "motion",
      start_time: at(1, 0) + i * 60,
      end_time: at(1, 0) + i * 60 + 20,
    }));
    const yesterday: Event[] = Array.from({ length: 8 }, (_, i) => ({
      ...motion,
      id: `yesterday-${i}`,
      label: i === 0 ? "delivery" : "motion",
      start_time: yesterdayStart + 10 * 3600 + i * 60,
      end_time: yesterdayStart + 10 * 3600 + i * 60 + 20,
    }));
    // Newest first: page 1 holds today's 20 events, page 2 holds yesterday's.
    const fetchMock = stubEventsApi([...yesterday, ...today]);
    window.history.replaceState(null, "", "/#/events");
    render(<Events />);
    await waitForRows(20);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(20), { timeout: 5000 });
    expect(pageRequests(fetchMock)).toEqual(["/api/events?limit=20"]);

    fireEvent.click(screen.getByRole("button", { name: "Previous timeline day" }));
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(8), { timeout: 5000 });
    expect(screen.queryByText("No events on this day.")).not.toBeInTheDocument();
    expect(document.querySelector('.review-marker[data-label="delivery"]')).not.toBeNull();
    expect(rows()).toHaveLength(20);

    // Step to the day after next, which has no events at all, before returning.
    fireEvent.click(screen.getByRole("button", { name: "Next timeline day" }));
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(20), { timeout: 5000 });
    expect(screen.queryByText("No events on this day.")).not.toBeInTheDocument();
  });

  it("filters all pages by the timeline window using the server total", async () => {
    const many: Event[] = Array.from({ length: 34 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      label: i === 0 ? "person" : "motion",
      start_time: at(0, 0) + 30 + i * 120,
      end_time: at(0, 0) + 40 + i * 120,
      has_clip: true,
      has_snapshot: true,
    }));
    const fetchMock = stubEventsApi(many);
    render(<Events />);
    await waitForRows(20);
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(34), { timeout: 5000 });
    expect(screen.getByText("34 events", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("1–20 of 34 events")).toBeInTheDocument();

    const track = screen.getByRole("slider", { name: "Events timeline" });
    mockRect(track);
    // Drag across the whole day: 34 events match, more than one page.
    fireEvent.pointerDown(track, { clientX: 0, clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: WIDTH, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: WIDTH, clientY: 30, pointerId: 1 });

    await waitFor(() => expect(pageRequests(fetchMock).at(-1)).toContain("after="), { timeout: 5000 });
    const windowUrl = new URL(pageRequests(fetchMock).at(-1)!, "http://localhost");
    expect(windowUrl.searchParams.get("after")).toBe(String(dayStart));
    expect(windowUrl.searchParams.get("before")).toBe(String(dayStart + DAY));
    expect(screen.getByText("34 events", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("1–20 of 34 events")).toBeInTheDocument();
    await waitForRows(20);

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    await waitForRows(14);
    expect(screen.getByText("21–34 of 34 events")).toBeInTheDocument();
    expect(new URL(pageRequests(fetchMock).at(-1)!, "http://localhost").searchParams.get("offset")).toBe("20");

    fireEvent.click(screen.getByRole("button", { name: /Clear selection/ }));
    await waitForRows(20);
    expect(pageRequests(fetchMock).at(-1)).toBe("/api/events?limit=20");
    expect(screen.getByText("1–20 of 34 events")).toBeInTheDocument();
  });

  it("renders the timeline day, ticks and labels in the configured timezone and 12 hour clock", async () => {
    const ui = { timezone: "America/New_York", time_format: "12hour", date_style: "medium", time_style: "medium" };
    // 2026-12-21 04:30 UTC is 2026-12-20 23:30 in New York (EST).
    const start = Date.UTC(2026, 11, 21, 4, 30, 0) / 1000;
    const nyEvent: Event = {
      ...person,
      id: "ev-ny",
      start_time: start,
      end_time: start + 120,
    };
    const fetchMock = stubEventsApi([nyEvent], { ui });
    render(<Events />);
    const expectedTime = timeOf(start, ui);
    expect(expectedTime).toMatch(/^11:30:00\s?(AM|PM)$/i);
    // The list row uses the configured zone and format.
    await waitFor(() => expect(rows().join(" ")).toContain(dateTimeOf(start, ui)), { timeout: 5000 });
    await waitFor(() => expect(document.querySelectorAll(".review-marker")).toHaveLength(1), { timeout: 5000 });

    // The timeline day is the configured-zone day (Dec 20), not Dec 21.
    expect(screen.getByText("Sun, Dec 20, 2026")).toBeInTheDocument();
    const bounds = dayBoundsFor("2026-12-20", ui);
    const track = screen.getByRole("slider", { name: "Events timeline" });
    expect(track).toHaveAttribute("aria-valuemin", String(bounds.after));
    expect(track).toHaveAttribute("aria-valuemax", String(bounds.before + 1));
    const marker = document.querySelector(".review-marker") as HTMLElement;
    expect(marker.getAttribute("aria-label")?.toLowerCase()).toBe(`Event person at ${expectedTime}`.toLowerCase());
    // Ticks follow the 12 hour format in New York time.
    const tickLabels = [...document.querySelectorAll(".timeline-tick-label")].map((el) => el.textContent ?? "");
    expect(tickLabels.length).toBeGreaterThan(0);
    expect(tickLabels.every((label) => /^\d{1,2}:\d{2}\s?(AM|PM)$/i.test(label))).toBe(true);
    expect(tickLabels.some((label) => /^12:00\s?PM$/i.test(label))).toBe(true);
    // The day query asked for the configured-zone day bounds.
    const dayReq = new URL(timelineRequests(fetchMock).at(-1)!, "http://localhost");
    expect(dayReq.searchParams.get("after")).toBe(String(bounds.after));
    expect(dayReq.searchParams.get("before")).toBe(String(bounds.before));
  });
});
