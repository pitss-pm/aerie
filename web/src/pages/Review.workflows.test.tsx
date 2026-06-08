import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";
import Review from "./Review";
import type { Camera, Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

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

type ApiState = { events: Event[]; deleteStatus?: number; deleteMessage?: string };

function stubReviewApi(state: ApiState) {
  const fetchMock = stubFetch((url, init) => {
    if (url === "/api/cameras") return jsonResponse(cameras);
    if (url === "/api/labels") return jsonResponse(["person", "car", "motion"]);
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [dayjs().format("YYYY-MM-DD")]: true });
    if (url.startsWith("/api/review/activity/motion?")) return jsonResponse(bins);
    if (url.startsWith("/api/events?") && !init?.method) return jsonResponse(state.events);
    if (url.startsWith("/api/events/") && init?.method === "DELETE") {
      if (state.deleteStatus && state.deleteStatus >= 400) {
        return jsonResponse({ message: state.deleteMessage ?? "delete failed" }, state.deleteStatus, "Internal Server Error");
      }
      const id = url.split("/")[3];
      state.events = state.events.filter((e) => e.id !== id);
      return jsonResponse({ success: true });
    }
    throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
  });
  return fetchMock;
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
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Review timeline", () => {
  it("renders motion bars, event markers, hour ticks and event cards", async () => {
    stubReviewApi({ events: [person, motion, car] });
    render(<Review />);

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
    render(<Review />);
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
    render(<Review />);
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
    render(<Review />);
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
    render(<Review />);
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
    render(<Review />);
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

describe("Review filters and navigation", () => {
  it("filters events by search text, shows the filter count and clears filters", async () => {
    stubReviewApi({ events: [person, motion, car] });
    render(<Review />);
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
    render(<Review />);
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

    // Zone filter sends the zone to the events API and narrows the list.
    const zoneBox = screen.getByRole("combobox", { name: "Filter by zone" });
    fireEvent.mouseDown(zoneBox);
    const porchOption = await screen.findByText("porch", { selector: ".ant-select-item-option-content" });
    fireEvent.click(porchOption);
    await waitFor(() => expect(cardIds()).toEqual(["review-event-ev-person"]));
    expect(screen.getByText("1 filter active")).toBeInTheDocument();
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url));
      expect(urls.some((u) => u.startsWith("/api/events?") && u.includes("zones=porch"))).toBe(true);
    });
  });

  it("navigates between days and returns to today", async () => {
    const fetchMock = stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByRole("button", { name: /person on cam0/ });

    const todayLabel = dayjs().format("dddd, MMMM D, YYYY");
    expect(screen.getByText(todayLabel)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();

    const yesterday = dayjs().subtract(1, "day");
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    expect(screen.getByText(yesterday.format("dddd, MMMM D, YYYY"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Today" })).toBeEnabled();
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url));
      expect(urls.some((u) => u.startsWith("/api/events?") && u.includes(`after=${yesterday.startOf("day").unix()}`))).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Next day" }));
    expect(screen.getByText(todayLabel)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByText(todayLabel)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();
  });

  it("switches between card and compact list views and remembers the choice", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    const { unmount } = render(<Review />);
    await screen.findByRole("button", { name: /person on cam0/ });
    expect(document.querySelector('[data-view="cards"]')).toBeInTheDocument();

    await user.click(screen.getByText("List"));
    expect(document.querySelector('[data-view="list"]')).toBeInTheDocument();
    expect(localStorage.getItem("aerie-review-view")).toBe("list");
    expect(cardButtons()).toHaveLength(3);

    unmount();
    render(<Review />);
    await screen.findByRole("button", { name: /person on cam0/ });
    expect(document.querySelector('[data-view="list"]')).toBeInTheDocument();
    await user.click(screen.getByText("Cards"));
    expect(document.querySelector('[data-view="cards"]')).toBeInTheDocument();
  });

  it("keeps showing events when motion cannot be read", async () => {
    stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse([]);
      if (url === "/api/labels") return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/events?")) return jsonResponse([person]);
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse({ message: "motion is down" }, 500, "Internal Server Error");
      throw new Error(`unexpected request ${url}`);
    });
    render(<Review />);
    expect(await screen.findByText("The motion cannot be read")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /person on cam0/ })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: /Motion and events timeline/i })).toBeInTheDocument();
  });
});

describe("Review event detail drawer", () => {
  async function openPerson() {
    const user = userEvent.setup();
    render(<Review />);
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

  it("navigates previous and next events and shows missing media states", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const { user, dialog } = await openPerson();
    let view = within(dialog);

    // Next (newer) is the ongoing car with no snapshot and no clip.
    await user.click(view.getByRole("button", { name: "Next event" }));
    await waitFor(() => expect(within(dialog).getByText("3 of 3")).toBeInTheDocument());
    view = within(dialog);
    expect(view.getAllByText("car").length).toBeGreaterThan(0);
    expect(view.getAllByText("Ongoing").length).toBeGreaterThan(0);
    expect(view.getByText("No snapshot was kept for this event.")).toBeInTheDocument();
    expect(view.getByText("No clip was kept for this event.")).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Download snapshot" })).toBeDisabled();
    expect(view.getByRole("button", { name: "Download clip" })).toBeDisabled();
    expect(view.queryByRole("link", { name: "Download snapshot" })).not.toBeInTheDocument();
    expect(view.getByRole("button", { name: "Next event" })).toBeDisabled();

    // Previous goes back to person, then to the earliest event (motion).
    await user.click(view.getByRole("button", { name: "Previous event" }));
    await waitFor(() => expect(within(dialog).getByText("2 of 3")).toBeInTheDocument());
    await user.click(within(dialog).getByRole("button", { name: "Previous event" }));
    await waitFor(() => expect(within(dialog).getByText("1 of 3")).toBeInTheDocument());
    expect(within(dialog).getAllByText("motion").length).toBeGreaterThan(0);
    expect(within(dialog).getByRole("button", { name: "Previous event" })).toBeDisabled();
  });

  it("shows clip and snapshot failure states with a retry", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const { dialog } = await openPerson();
    const view = within(dialog);

    fireEvent.error(view.getByLabelText("Clip of person on cam0"));
    expect(await view.findByText("The clip cannot be played")).toBeInTheDocument();
    expect(view.getByText("The clip could not be loaded. Try again, or download it below.")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(view.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(view.queryByText("The clip cannot be played")).not.toBeInTheDocument());
    expect(view.getByLabelText("Clip of person on cam0")).toBeInTheDocument();

    fireEvent.error(view.getByAltText("Snapshot of person on cam0"));
    expect(await view.findByText("No snapshot was kept for this event.")).toBeInTheDocument();
  });

  it("closes the drawer", async () => {
    stubReviewApi({ events: [person, motion, car] });
    const user = userEvent.setup();
    render(<Review />);
    await user.click(await screen.findByRole("button", { name: /person on cam0/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByText("Delete event")).not.toBeInTheDocument());
  });

  it("deletes an event after confirmation and reloads the list", async () => {
    const state: ApiState = { events: [person, motion, car] };
    const fetchMock = stubReviewApi(state);
    const user = userEvent.setup();
    render(<Review />);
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
    render(<Review />);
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
});
