import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import dayjs from "dayjs";
import Timeline from "./Timeline";
import type { TimelineProps } from "./Timeline";
import { stubAntdEnvironment } from "../../test/helpers";
import type { MotionBinLike, RecordingLike, TimelineEvent } from "../../lib/timeline";

const from = dayjs("2026-12-22 00:00:00").unix();
const before = from + 24 * 3600;
const at = (h: number, m: number, s = 0) => from + h * 3600 + m * 60 + s;
const xAt = (time: number, width = 1000) => ((time - from) / (before - from)) * width;

const person: TimelineEvent = {
  id: "ev-person",
  camera: "cam0",
  label: "person",
  sub_label: "adult",
  start_time: at(3, 15),
  end_time: at(3, 20),
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  zones: ["porch"],
  entered_zones: ["porch"],
  has_clip: true,
  has_snapshot: true,
};
const motionEvent: TimelineEvent = {
  id: "ev-motion",
  camera: "cam0",
  label: "motion",
  sub_label: null,
  start_time: at(3, 10),
  end_time: at(3, 12),
  score: 0.01,
  top_score: 0.03,
  stationary: false,
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};
const car: TimelineEvent = {
  id: "ev-car",
  camera: "cam1",
  label: "car",
  sub_label: null,
  start_time: at(5, 40),
  end_time: null,
  score: 0.7,
  top_score: 0.75,
  stationary: true,
  zones: ["drive"],
  entered_zones: ["drive"],
  has_clip: false,
  has_snapshot: false,
};
const events = [person, motionEvent, car];
const bins: MotionBinLike[] = [
  { start_time: at(3, 10), motion: 60, camera: "cam0" },
  { start_time: at(5, 40), motion: 90, camera: "cam1" },
];
const recordings: RecordingLike[] = [
  { id: "a", start_time: at(10, 0), end_time: at(10, 30), duration: 1800, motion: 3 },
  { id: "b", start_time: at(12, 0), end_time: at(12, 10), duration: 600, motion: 0 },
];

function mockRect(el: HTMLElement, width = 1000, left = 0, height = 148) {
  el.getBoundingClientRect = () =>
    ({
      x: left,
      y: 0,
      left,
      top: 0,
      right: left + width,
      bottom: height,
      width,
      height,
      toJSON: () => ({}),
    }) as DOMRect;
  return el;
}

type MockFn = ReturnType<typeof vi.fn>;

function setup(overrides: Partial<TimelineProps> = {}, name: string | RegExp = /Motion and events timeline/i) {
  const spies = {
    onCursorChange: vi.fn(),
    onSeek: vi.fn(),
    onSelectRange: vi.fn(),
    onClearSelection: vi.fn(),
    onEventActivate: vi.fn(),
  };
  const props: TimelineProps = {
    from,
    before,
    events,
    motion: bins,
    ...spies,
    ...overrides,
  };
  const view = render(<Timeline {...props} />);
  const track = screen.getByRole("slider", { name }) as HTMLElement;
  const minimap = screen.getByRole("slider", { name: "Timeline overview" }) as HTMLElement;
  mockRect(track);
  mockRect(minimap, 1000, 0, 34);
  return {
    track,
    minimap,
    view,
    selection: overrides.selection,
    onCursorChange: (overrides.onCursorChange ?? spies.onCursorChange) as MockFn,
    onSeek: (overrides.onSeek ?? spies.onSeek) as MockFn,
    onSelectRange: (overrides.onSelectRange ?? spies.onSelectRange) as MockFn,
    onClearSelection: (overrides.onClearSelection ?? spies.onClearSelection) as MockFn,
    onEventActivate: (overrides.onEventActivate ?? spies.onEventActivate) as MockFn,
  };
}

function PlaybackHarness({ onSeek }: { onSeek?: (t: number) => void }) {
  const [cursor, setCursor] = useState<number | null>(null);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  return (
    <Timeline
      from={from}
      before={before}
      events={events}
      motion={bins}
      recordings={recordings}
      variant="playback"
      ariaLabel="Recording timeline"
      cursor={cursor}
      selection={selection}
      onCursorChange={setCursor}
      onSeek={(t) => {
        setCursor(t);
        onSeek?.(t);
      }}
      onSelectRange={(range) => {
        setSelection(range);
        setCursor(range.start);
      }}
      onClearSelection={() => setSelection(null)}
    />
  );
}

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Timeline event spans and legend", () => {
  it("highlights events across their duration, styled by label and state", () => {
    setup({ selection: { start: at(3, 0), end: at(3, 30) }, activeEventId: "ev-person" });

    const markers = document.querySelectorAll(".review-marker");
    expect(markers).toHaveLength(3);
    const personEl = document.querySelector('.review-marker[data-label="person"]') as HTMLElement;
    expect(personEl).toBeInTheDocument();
    expect(personEl.tagName).toBe("BUTTON");
    expect(personEl).toHaveAttribute("aria-label", "Event person at 03:15:00");
    // Starts at 03:15 and spans the 5 minute duration.
    expect(personEl.style.left).toContain("13.5416");
    expect(personEl.style.width).toContain("0.3472");
    expect(personEl.style.minWidth).toBe("6px");
    expect(personEl).toHaveAttribute("data-active", "true");
    expect(personEl).toHaveAttribute("data-selected", "true");
    expect(personEl).toHaveAttribute("data-ongoing", "false");
    expect(personEl.getAttribute("style")).toMatch(/background/);

    // The ongoing car is outside the selection, dimmed and visually patterned.
    const carEl = document.querySelector('.review-marker[data-label="car"]') as HTMLElement;
    expect(carEl).toHaveAttribute("data-ongoing", "true");
    expect(carEl).toHaveAttribute("data-selected", "false");
    expect(carEl.style.opacity).toBe("0.28");
    expect(carEl.style.backgroundImage).toContain("repeating-linear-gradient");

    // Motion bins fill the day and the legend names the series.
    expect(document.querySelectorAll(".review-bar")).toHaveLength(288);
    const legend = document.querySelector(".timeline-legend") as HTMLElement;
    expect(within(legend).getByText("Motion")).toBeInTheDocument();
    expect(within(legend).getByText("Event")).toBeInTheDocument();
    expect(within(legend).getByText("person")).toBeInTheDocument();
    expect(within(legend).getByText("car")).toBeInTheDocument();
    // Full day tick labels are spaced out and end at 24:00.
    for (const label of ["00:00", "06:00", "12:00", "18:00", "24:00"]) {
      expect(screen.getByText(label, { selector: "span" })).toBeInTheDocument();
    }
  });

  it("shows recording coverage and a Recording legend when recordings are given", () => {
    setup({ variant: "playback", recordings, ariaLabel: "Recording timeline" }, "Recording timeline");
    expect(document.querySelectorAll(".timeline-recording")).toHaveLength(2);
    const legend = document.querySelector(".timeline-legend") as HTMLElement;
    expect(within(legend).getByText("Recording")).toBeInTheDocument();
    expect(within(legend).getByText("Motion")).toBeInTheDocument();
    expect(within(legend).getByText("Event")).toBeInTheDocument();
  });

  it("activates an event when its span is clicked", () => {
    const onEventActivate = vi.fn();
    setup({ onEventActivate });
    fireEvent.click(screen.getByRole("button", { name: "Event person at 03:15:00" }));
    expect(onEventActivate).toHaveBeenCalledWith(person);
  });

  it("falls back to seeking to the event start when no activation handler is set", () => {
    const onSeek = vi.fn();
    setup({ variant: "playback", ariaLabel: "Recording timeline", onSeek, onEventActivate: undefined }, "Recording timeline");
    fireEvent.click(screen.getByRole("button", { name: "Event person at 03:15:00" }));
    expect(onSeek).toHaveBeenCalledWith(person.start_time);
  });

  it("uses pseudo-element labels in visual legend mode", () => {
    render(
      <Timeline
        from={from}
        before={before}
        events={events}
        motion={bins}
        variant="events"
        compact
        legendLabelMode="visual"
        ariaLabel="Events timeline"
      />,
    );
    const legend = document.querySelector(".timeline-legend") as HTMLElement;
    expect(within(legend).queryByText("person")).toBeNull();
    const visual = legend.querySelector('[data-legend-label="person"]');
    expect(visual).toBeInTheDocument();
    expect(within(legend).getByText("Event")).toBeInTheDocument();
  });
});

describe("Timeline tooltips", () => {
  it("shows event details on hover and hides on leave", () => {
    const { track } = setup();
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 15)), clientY: 100 });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("person · adult · cam0");
    expect(tip).toHaveTextContent("03:15 – 03:20 · 5m 0s");
    expect(tip).toHaveTextContent("score 92%");
    expect(tip).toHaveTextContent("zones porch");
    expect(tip).toHaveTextContent("Click to jump to the event");

    fireEvent.pointerMove(track, { clientX: xAt(at(5, 40)), clientY: 100 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("car · cam1");
    expect(screen.getByRole("tooltip")).toHaveTextContent("05:40 – ongoing · ongoing");
    expect(screen.getByRole("tooltip")).toHaveTextContent("score 75%");
    expect(screen.getByRole("tooltip")).toHaveTextContent("zones drive");

    fireEvent.pointerLeave(track);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows motion bin details and event counts in the tooltip", () => {
    const { track } = setup();
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 10)), clientY: 30 });
    let tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("03:10 – 03:15");
    expect(tip).toHaveTextContent("motion on cam0");
    expect(tip).toHaveTextContent("1 event starting in this bin");

    fireEvent.pointerMove(track, { clientX: xAt(at(12, 0)), clientY: 30 });
    tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("no motion");
    expect(tip).toHaveTextContent("no events start in this bin");
  });

  it("shows recording details on hover in Playback", () => {
    const { track } = setup(
      { variant: "playback", recordings, ariaLabel: "Recording timeline" },
      "Recording timeline",
    );
    fireEvent.pointerMove(track, { clientX: xAt(at(10, 0)), clientY: 0 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("10:00:00 · Recording · 30m 0s · motion 3");

    fireEvent.pointerMove(track, { clientX: xAt(at(2, 0)), clientY: 0 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("02:00:00 · No recording");
    fireEvent.pointerLeave(track);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("Timeline pointer seeking and range selection", () => {
  it("selects a motion bin on a Review click and jumps to an event in the marker lane", () => {
    const { track, onSelectRange, onSeek, onCursorChange, onEventActivate } = setup();

    fireEvent.pointerDown(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1, button: 0 });
    expect(onSelectRange).toHaveBeenCalledWith({ start: at(3, 10), end: at(3, 15) }, { source: "bin" });
    expect(onCursorChange).toHaveBeenCalledWith(at(3, 10));
    expect(onSeek).not.toHaveBeenCalled();

    onSelectRange.mockClear();
    onEventActivate.mockClear();
    fireEvent.pointerDown(track, { clientX: xAt(at(5, 40)), clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(5, 40)), clientY: 100, pointerId: 1, button: 0 });
    expect(onEventActivate).toHaveBeenCalledWith(car);
    expect(onSelectRange).not.toHaveBeenCalled();
  });

  it("drags a range in Review with a live preview tooltip and commits on release", () => {
    const { track, onSelectRange, onCursorChange } = setup();
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 0)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("03:00 – 03:30");
    expect(screen.getByRole("tooltip")).toHaveTextContent("30m 0s selected · release to select");
    expect(document.querySelector(".review-selection")).toBeInTheDocument();
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 30)), clientY: 30, pointerId: 1 });
    expect(onSelectRange).toHaveBeenCalledWith({ start: at(3, 0), end: at(3, 30) }, { source: "drag" });
    expect(onCursorChange).toHaveBeenCalledWith(at(3, 0));
  });

  it("clicking the timeline seeks in Playback, and a tiny move still counts as a click", () => {
    const { track, onSeek, onSelectRange } = setup(
      { variant: "playback", recordings, ariaLabel: "Recording timeline" },
      "Recording timeline",
    );
    fireEvent.pointerDown(track, { clientX: 500, clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: 501, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: 501, clientY: 30, pointerId: 1 });
    expect(onSeek).toHaveBeenCalledWith(at(12, 0));
    expect(onSelectRange).not.toHaveBeenCalled();
  });

  it("drags a range in Playback with the live range label", () => {
    const { track, onSelectRange, onSeek } = setup(
      { variant: "playback", recordings, ariaLabel: "Recording timeline" },
      "Recording timeline",
    );
    fireEvent.pointerDown(track, { clientX: 250, clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: 750, clientY: 30, pointerId: 1 });
    expect(screen.getByText("06:00:00 – 18:00:00")).toBeInTheDocument();
    fireEvent.pointerUp(track, { clientX: 750, clientY: 30, pointerId: 1 });
    expect(onSelectRange).toHaveBeenCalledWith({ start: at(6, 0), end: at(18, 0) }, { source: "drag" });
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("drags a time window in Events and selects a bin on a plain click", () => {
    const { track, onSelectRange, onSeek } = setup(
      { variant: "events", compact: true, ariaLabel: "Events timeline" },
      "Events timeline",
    );
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 0)), clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(3, 30)), clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 30)), clientY: 100, pointerId: 1 });
    expect(onSelectRange).toHaveBeenCalledWith({ start: at(3, 0), end: at(3, 30) }, { source: "drag" });
    expect(onSeek).not.toHaveBeenCalled();

    onSelectRange.mockClear();
    fireEvent.pointerDown(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: xAt(at(3, 10)), clientY: 30, pointerId: 1, button: 0 });
    expect(onSelectRange).toHaveBeenCalledWith({ start: at(3, 10), end: at(3, 15) }, { source: "bin" });
  });

  it("drags the handlebar to seek live and commits on release", () => {
    const onSeek = vi.fn();
    const onCursorChange = vi.fn();
    const onSelectRange = vi.fn();
    const { track } = setup({
      variant: "playback",
      recordings,
      ariaLabel: "Recording timeline",
      cursor: at(10, 0),
      onCursorChange,
      onSeek,
      onSelectRange,
    }, "Recording timeline");

    // The cursor starts at 10:00: its pill and playhead are shown.
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
    expect(screen.getByTestId("timeline-handlebar")).toBeInTheDocument();
    expect(screen.getByText("10:00:00", { selector: "div" })).toBeInTheDocument();

    const cursorX = xAt(at(10, 0));
    fireEvent.pointerDown(track, { clientX: cursorX, clientY: 10, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(12, 0)), clientY: 10, pointerId: 1 });
    // Live label updates while dragging, before release.
    expect(screen.getByText("12:00:00", { selector: "div" })).toBeInTheDocument();
    expect(onCursorChange).toHaveBeenLastCalledWith(at(12, 0));
    expect(onSeek).not.toHaveBeenCalled();

    fireEvent.pointerUp(track, { clientX: xAt(at(12, 0)), clientY: 10, pointerId: 1 });
    expect(onSeek).toHaveBeenCalledWith(at(12, 0));
    expect(onSelectRange).not.toHaveBeenCalled();
  });

  it("starts a range drag, not a scrub, below the handlebar ruler", () => {
    const onSeek = vi.fn();
    const onSelectRange = vi.fn();
    const { track } = setup({
      variant: "playback",
      recordings,
      ariaLabel: "Recording timeline",
      cursor: at(10, 0),
      onSeek,
      onSelectRange,
    }, "Recording timeline");
    fireEvent.pointerDown(track, { clientX: xAt(at(10, 0)), clientY: 60, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(12, 0)), clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: xAt(at(12, 0)), clientY: 60, pointerId: 1 });
    expect(onSelectRange).toHaveBeenCalledWith({ start: at(10, 0), end: at(12, 0) }, { source: "drag" });
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("shows the committed selection band and clears it through the button", () => {
    const onClearSelection = vi.fn();
    const { selection } = setup({
      variant: "playback",
      recordings,
      ariaLabel: "Recording timeline",
      selection: { start: at(2, 0), end: at(3, 0) },
      onClearSelection,
    }, "Recording timeline");
    expect(selection).toEqual({ start: at(2, 0), end: at(3, 0) });
    expect(screen.getByTestId("timeline-selection")).toBeInTheDocument();
    expect(screen.getByText("02:00:00 – 03:00:00 · 1h 0m")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Clear selection/ }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("does not render a duplicate clear button in the Review timeline", () => {
    setup({ selection: { start: at(2, 0), end: at(3, 0) } });
    expect(screen.queryByRole("button", { name: /Clear selection/ })).toBeNull();
    expect(screen.getByTestId("timeline-selection")).toBeInTheDocument();
  });
});

describe("Timeline keyboard control", () => {
  it("moves, selects, jumps and clears in Review with the slider keyboard", () => {
    const onSelectRange = vi.fn();
    const onEventActivate = vi.fn();
    const onClearSelection = vi.fn();
    const onCursorChange = vi.fn();
    const { track } = setup({ onSelectRange, onEventActivate, onClearSelection, onCursorChange });

    expect(track).toHaveAttribute("aria-valuemin", "0");
    expect(track).toHaveAttribute("aria-valuemax", String(86400));
    fireEvent.focus(track);
    expect(track).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(onCursorChange).toHaveBeenLastCalledWith(at(0, 5));
    expect(track).toHaveAttribute("aria-valuenow", "300");
    fireEvent.keyDown(track, { key: "ArrowRight", shiftKey: true });
    expect(onCursorChange).toHaveBeenLastCalledWith(at(1, 5));
    fireEvent.keyDown(track, { key: "End" });
    expect(onCursorChange).toHaveBeenLastCalledWith(before - 300);
    fireEvent.keyDown(track, { key: "Home" });
    expect(onCursorChange).toHaveBeenLastCalledWith(from);

    // Enter in a quiet bin selects that bin.
    fireEvent.keyDown(track, { key: "Enter" });
    expect(onSelectRange).toHaveBeenCalledWith({ start: from, end: from + 300 }, { source: "bin" });

    // Space near an event jumps to it.
    onSelectRange.mockClear();
    for (let i = 0; i < 38; i++) fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(onCursorChange).toHaveBeenLastCalledWith(at(3, 10));
    expect(track).toHaveAttribute("aria-valuenow", String(3 * 3600 + 600));
    fireEvent.keyDown(track, { key: " " });
    expect(onEventActivate).toHaveBeenCalledWith(motionEvent);
    expect(onSelectRange).not.toHaveBeenCalled();

    fireEvent.keyDown(track, { key: "Escape" });
    expect(onClearSelection).not.toHaveBeenCalled(); // no selection prop in this setup
  });

  it("clears an active selection with Escape and shows focus tooltip details", () => {
    const onClearSelection = vi.fn();
    const { track } = setup({
      selection: { start: at(3, 0), end: at(3, 30) },
      onClearSelection,
    });
    fireEvent.focus(track);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    fireEvent.keyDown(track, { key: "Escape" });
    expect(onClearSelection).toHaveBeenCalledTimes(1);

    // Move to the person event (03:15 = 39 steps of 5 minutes) and check focus tooltip.
    fireEvent.keyDown(track, { key: "Home" });
    for (let i = 0; i < 39; i++) fireEvent.keyDown(track, { key: "ArrowRight" });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("person · adult · cam0");
    expect(tip).toHaveTextContent("score 92%");
    expect(tip).toHaveTextContent("zones porch");
    expect(tip).toHaveTextContent("Enter to open this event");
  });

  it("uses the Playback keyboard steps and aria values", () => {
    const seen: number[] = [];
    render(<PlaybackHarness onSeek={(t) => seen.push(t)} />);
    const track = screen.getByRole("slider", { name: "Recording timeline" });
    mockRect(track);
    expect(track).toHaveAttribute("aria-valuemin", String(from));
    expect(track).toHaveAttribute("aria-valuemax", String(before));
    expect(track).toHaveAttribute("aria-valuetext", "No time selected");

    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuetext", "00:01:00, no recording");
    fireEvent.keyDown(track, { key: "ArrowRight", shiftKey: true });
    expect(track).toHaveAttribute("aria-valuetext", "00:06:00, no recording");
    fireEvent.keyDown(track, { key: "PageDown" });
    expect(track).toHaveAttribute("aria-valuetext", "01:06:00, no recording");
    fireEvent.keyDown(track, { key: "PageUp" });
    expect(track).toHaveAttribute("aria-valuetext", "00:06:00, no recording");
    fireEvent.keyDown(track, { key: "Home" });
    expect(track).toHaveAttribute("aria-valuetext", "00:00:00, no recording");
    fireEvent.keyDown(track, { key: "End" });
    expect(track).toHaveAttribute("aria-valuetext", "00:00:00, no recording");
    fireEvent.keyDown(track, { key: "Home" });
    fireEvent.keyDown(track, { key: "Enter" });
    expect(seen).toEqual([from]);

    // Move to a recorded time and check the recorded aria text.
    for (let i = 0; i < 11; i++) fireEvent.keyDown(track, { key: "PageDown" });
    expect(track).toHaveAttribute("aria-valuetext", "11:00:00, no recording");
    for (let i = 0; i < 60; i++) fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuetext", "12:00:00, recorded");

    // Create a selection by dragging, then Escape clears it.
    fireEvent.pointerDown(track, { clientX: xAt(at(10, 0)), clientY: 60, pointerId: 1, button: 0 });
    fireEvent.pointerMove(track, { clientX: xAt(at(10, 30)), clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: xAt(at(10, 30)), clientY: 60, pointerId: 1 });
    expect(screen.getByTestId("timeline-selection")).toBeInTheDocument();
    fireEvent.keyDown(track, { key: "Escape" });
    expect(screen.queryByTestId("timeline-selection")).toBeNull();
  });
});

describe("Timeline zoom, pan and minimap", () => {
  it("zooms around the playhead through 24h, 6h and 1h levels and resets", () => {
    const { track, onSeek } = setup({
      variant: "playback",
      recordings,
      events: [person, motionEvent],
      ariaLabel: "Recording timeline",
      cursor: at(10, 0),
    }, "Recording timeline");

    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    const zoomOut = screen.getByRole("button", { name: "Zoom out" });
    const reset = screen.getByRole("button", { name: "Reset zoom" });
    expect(zoomOut).toBeDisabled();
    expect(reset).toBeDisabled();
    expect(screen.getByText("24h")).toBeInTheDocument();
    const viewport = screen.getByTestId("timeline-viewport");
    expect(viewport.style.left).toBe("0%");
    expect(viewport.style.width).toBe("100%");

    fireEvent.click(zoomIn);
    expect(screen.getByText("6h")).toBeInTheDocument();
    expect(screen.getByText("07:00 – 13:00")).toBeInTheDocument();
    // Motion bars are clipped to the visible six hours.
    expect(document.querySelectorAll(".review-bar")).toHaveLength(72);
    // Events outside the window are not rendered; the person inside 07:00–13:00? no, 03:15 is out.
    expect(document.querySelectorAll(".review-marker")).toHaveLength(0);
    // The playhead stays at 10:00, in the middle of the window.
    expect(screen.getByTestId("timeline-cursor")).toHaveStyle({ left: "50%" });
    expect(parseFloat(viewport.style.left)).toBeCloseTo(29.1667, 3);
    expect(parseFloat(viewport.style.width)).toBeCloseTo(25, 4);

    fireEvent.click(zoomIn);
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(screen.getByText("09:30 – 10:30")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-bar")).toHaveLength(12);
    expect(zoomIn).toBeDisabled();
    // Quarter-hour labels and five minute ticks replace the hour ticks.
    for (const label of ["09:30", "09:45", "10:00", "10:15", "10:30"]) {
      expect(screen.getByText(label, { selector: "span" })).toBeInTheDocument();
    }
    expect(screen.queryByText("06:00", { selector: "span" })).toBeNull();

    fireEvent.click(reset);
    expect(screen.getByText("24h")).toBeInTheDocument();
    expect(document.querySelectorAll(".review-bar")).toHaveLength(288);
    expect(document.querySelectorAll(".review-marker")).toHaveLength(2);
    expect(zoomOut).toBeDisabled();
    // Zooming did not seek the player.
    expect(onSeek).not.toHaveBeenCalled();
    // The slider still reports the full-day aria range.
    expect(track).toHaveAttribute("aria-valuemin", String(from));
    expect(track).toHaveAttribute("aria-valuemax", String(before));
  });

  it("pans the zoomed window with the pan buttons and clamps at the day edges", () => {
    setup({
      variant: "playback",
      recordings,
      ariaLabel: "Recording timeline",
      cursor: at(10, 0),
    }, "Recording timeline");
    const earlier = screen.getByRole("button", { name: "Pan earlier" });
    const later = screen.getByRole("button", { name: "Pan later" });
    expect(earlier).toBeDisabled();
    expect(later).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("07:00 – 13:00")).toBeInTheDocument();
    expect(earlier).toBeEnabled();
    expect(later).toBeEnabled();

    fireEvent.click(later);
    expect(screen.getByText("08:30 – 14:30")).toBeInTheDocument();
    fireEvent.click(earlier);
    expect(screen.getByText("07:00 – 13:00")).toBeInTheDocument();
    for (let i = 0; i < 6; i++) fireEvent.click(earlier);
    expect(screen.getByText("00:00 – 06:00")).toBeInTheDocument();
    expect(earlier).toBeDisabled();
    // Panning far right stops at the end of the day.
    for (let i = 0; i < 20; i++) fireEvent.click(later);
    expect(screen.getByText("18:00 – 24:00")).toBeInTheDocument();
    expect(later).toBeDisabled();
  });

  it("zooms and pans with the wheel around the pointer", () => {
    const { track } = setup({
      variant: "playback",
      recordings,
      ariaLabel: "Recording timeline",
      cursor: at(10, 0),
    }, "Recording timeline");

    fireEvent.wheel(track, { deltaY: -100, ctrlKey: true, clientX: xAt(at(10, 0)) });
    expect(screen.getByText("6h")).toBeInTheDocument();
    expect(screen.getByText("07:00 – 13:00")).toBeInTheDocument();

    // A plain wheel scroll pans a zoomed window (500px of 6h = 3h).
    fireEvent.wheel(track, { deltaY: 500, clientX: xAt(at(10, 0)) });
    expect(screen.getByText("10:00 – 16:00")).toBeInTheDocument();

    // Ctrl+wheel down zooms back out.
    fireEvent.wheel(track, { deltaY: 100, ctrlKey: true, clientX: xAt(at(10, 0)) });
    expect(screen.getByText("24h")).toBeInTheDocument();
    // At 24h a plain wheel is left to the page.
    fireEvent.wheel(track, { deltaY: 120, clientX: 500 });
    expect(screen.getByText("24h")).toBeInTheDocument();
  });

  it("shows event highlights and the viewport in the minimap, and clicking it seeks and centers", () => {
    const onSeek = vi.fn();
    const { minimap, onCursorChange } = setup({
      variant: "playback",
      recordings,
      ariaLabel: "Recording timeline",
      cursor: at(10, 0),
      onSeek,
    }, "Recording timeline");

    expect(document.querySelectorAll(".timeline-minimap-event")).toHaveLength(3);
    expect(document.querySelectorAll(".timeline-minimap-recording")).toHaveLength(2);
    expect(document.querySelectorAll(".timeline-minimap-motion").length).toBeGreaterThan(0);
    expect(minimap).toHaveAttribute("aria-valuemin", String(from));
    expect(minimap).toHaveAttribute("aria-valuemax", String(before));

    // Clicking the minimap seeks to that time and moves the playhead.
    fireEvent.pointerDown(minimap, { clientX: 750, clientY: 10, pointerId: 2, button: 0 });
    fireEvent.pointerUp(minimap, { clientX: 750, clientY: 10, pointerId: 2 });
    expect(onSeek).toHaveBeenCalledWith(at(18, 0));
    expect(onCursorChange).toHaveBeenLastCalledWith(at(18, 0));

    // Zoom in: clicking at 75% of the minimap seeks and centers the window there.
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("07:00 – 13:00")).toBeInTheDocument();
    fireEvent.pointerDown(minimap, { clientX: 750, clientY: 10, pointerId: 2, button: 0 });
    fireEvent.pointerUp(minimap, { clientX: 750, clientY: 10, pointerId: 2 });
    expect(onSeek).toHaveBeenLastCalledWith(at(18, 0));
    expect(screen.getByText("15:00 – 21:00")).toBeInTheDocument();
    expect(parseFloat(screen.getByTestId("timeline-viewport").style.left)).toBeCloseTo(62.5, 3);

    // Dragging the viewport pans it without seeking.
    const beforeCalls = onSeek.mock.calls.length;
    fireEvent.pointerDown(minimap, { clientX: 750, clientY: 10, pointerId: 2, button: 0 });
    fireEvent.pointerMove(minimap, { clientX: 650, clientY: 10, pointerId: 2 });
    fireEvent.pointerUp(minimap, { clientX: 650, clientY: 10, pointerId: 2 });
    expect(onSeek).toHaveBeenCalledTimes(beforeCalls);
    // Moving left from 18:00 by 10% of the day (2.4h) centers 15:36.
    expect(screen.getByText("12:36 – 18:36")).toBeInTheDocument();
  });

  it("supports keyboard control on the minimap", () => {
    const onSeek = vi.fn();
    const { minimap, onCursorChange } = setup({ onSeek, cursor: undefined });
    minimap.focus();
    const noon = from + 12 * 3600;
    fireEvent.keyDown(minimap, { key: "ArrowRight" });
    expect(onCursorChange).toHaveBeenLastCalledWith(noon + 300);
    fireEvent.keyDown(minimap, { key: "End" });
    expect(onCursorChange).toHaveBeenLastCalledWith(before);
    fireEvent.keyDown(minimap, { key: "Enter" });
    expect(onSeek).toHaveBeenLastCalledWith(before);
  });
});

describe("Timeline rolling refresh, configured clock and keyboard visibility", () => {
  it("keeps zoom, cursor, focus and hover across bounds that slide under the same resetKey, and resets on a new key", () => {
    const onSelectRange = vi.fn();
    const onCursorChange = vi.fn();
    const make = (f: number, b: number, key: string) => (
      <Timeline
        from={f}
        before={b}
        events={events}
        motion={bins}
        resetKey={key}
        onSelectRange={onSelectRange}
        onCursorChange={onCursorChange}
      />
    );
    const { rerender } = render(make(from, before, "last24h"));
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    mockRect(track);

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("11:30 – 12:30");

    fireEvent.focus(track);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuenow", String(11 * 3600 + 35 * 60));
    const zoomedX = ((at(11, 52, 30) - at(11, 30)) / 3600) * 1000;
    fireEvent.pointerMove(track, { clientX: zoomedX, clientY: 30, pointerId: 1 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("11:50 – 11:55");

    // A rolling tick slides both bounds by 30 seconds; the resetKey stays.
    rerender(make(from + 30, before + 30, "last24h"));
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("11:30 – 12:30");
    expect(track).toHaveAttribute("aria-valuenow", String(11 * 3600 + 35 * 60 - 30));
    expect(track).toHaveAttribute("aria-valuetext", "11:35");
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
    expect(screen.getByRole("tooltip")).toHaveTextContent("11:50 – 11:55");

    // A real range change resets zoom, cursor and interaction state.
    rerender(make(from + 30, before + 30, "day:2026-12-23"));
    expect(screen.getByText("24h")).toBeInTheDocument();
    expect(document.querySelector(".timeline-view-range")).toBeNull();
    expect(track).not.toHaveAttribute("aria-valuenow");
    expect(screen.queryByTestId("timeline-cursor")).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("starts keyboard navigation inside the zoomed window and pans to keep the playhead visible", () => {
    const { track, onSelectRange, onCursorChange } = setup({ events: [person, motionEvent] });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("11:30 – 12:30");

    fireEvent.focus(track);
    expect(track).toHaveAttribute("aria-valuenow", String(11 * 3600 + 1800));
    expect(track).toHaveAttribute("aria-valuetext", "11:30");
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(onCursorChange).toHaveBeenLastCalledWith(at(11, 35));
    expect(track).toHaveAttribute("aria-valuenow", String(11 * 3600 + 35 * 60));
    expect(track).toHaveAttribute("aria-valuetext", "11:35");
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("11:35");
    expect(tip).toHaveTextContent("Enter selects 11:35 – 11:40");

    fireEvent.keyDown(track, { key: "Enter" });
    expect(onSelectRange).toHaveBeenLastCalledWith({ start: at(11, 35), end: at(11, 40) }, { source: "bin" });

    // Stepping past the right edge pans the one hour window along.
    fireEvent.keyDown(track, { key: "ArrowRight", shiftKey: true });
    expect(onCursorChange).toHaveBeenLastCalledWith(at(12, 35));
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("12:05 – 13:05");
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
    expect(track).toHaveAttribute("aria-valuetext", "12:35");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Enter selects 12:35 – 12:40");
  });

  it("keeps Playback keyboard steps inside the zoomed window", () => {
    const { track } = setup(
      { variant: "playback", recordings, ariaLabel: "Recording timeline" },
      "Recording timeline",
    );
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(document.querySelector(".timeline-view-range")).toHaveTextContent("11:30 – 12:30");
    fireEvent.focus(track);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(track).toHaveAttribute("aria-valuetext", "11:31:00, no recording");
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
  });

  it("draws rolling motion bins at their real span and names the real bin in the tooltip", () => {
    const utcConfig = { timezone: "UTC", hour12: false };
    const rFrom = Date.UTC(2026, 11, 21, 15, 30, 31) / 1000;
    const rBefore = rFrom + 86400;
    const binA = Date.UTC(2026, 11, 22, 15, 25, 0) / 1000;
    const binB = binA + 300;
    const rBins: MotionBinLike[] = [
      { start_time: binA, motion: 80, camera: "cam0" },
      { start_time: binB, motion: 90, camera: "cam1" },
    ];
    const onSelectRange = vi.fn();
    render(
      <Timeline
        from={rFrom}
        before={rBefore}
        events={[]}
        motion={rBins}
        timeConfig={utcConfig}
        onSelectRange={onSelectRange}
      />,
    );
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    mockRect(track);
    const active = [...document.querySelectorAll(".timeline-bar")].filter(
      (el) => el.getAttribute("data-motion") === "true",
    ) as HTMLElement[];
    expect(active).toHaveLength(2);
    expect(parseFloat(active[0].style.left)).toBeCloseTo(((binA - rFrom) / 86400) * 100, 3);
    expect(parseFloat(active[0].style.width)).toBeCloseTo((300 / 86400) * 100, 3);

    const x = ((binA + 150 - rFrom) / 86400) * 1000;
    fireEvent.pointerMove(track, { clientX: x, clientY: 30, pointerId: 1 });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("15:25 – 15:30");
    expect(tip).toHaveTextContent("motion on cam0");
    fireEvent.pointerDown(track, { clientX: x, clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: x, clientY: 30, pointerId: 1, button: 0 });
    expect(onSelectRange).toHaveBeenLastCalledWith({ start: binA, end: binB }, { source: "bin" });

    // The axis labels the real hour and the real 15:30 window end, not 24:00.
    expect(screen.getByText("15:30", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText("24:00", { selector: "span" })).toBeNull();
  });

  it("formats ticks, tooltips, status, pill, selection and ARIA with the configured clock and timezone", () => {
    const utcConfig = { timezone: "UTC", hour12: true };
    const utcFrom = Date.UTC(2026, 11, 22, 0, 0, 0) / 1000;
    const utcBefore = utcFrom + 86400;
    const utcEvent: TimelineEvent = {
      ...person,
      id: "ev-utc",
      start_time: utcFrom + 13 * 3600 + 15 * 60,
      end_time: utcFrom + 13 * 3600 + 20 * 60,
    };
    const utcBins: MotionBinLike[] = [{ start_time: utcFrom + 13 * 3600 + 5 * 60, motion: 60, camera: "cam0" }];
    const selection = { start: utcFrom + 13 * 3600 + 5 * 60, end: utcFrom + 13 * 3600 + 10 * 60 };
    render(
      <Timeline
        from={utcFrom}
        before={utcBefore}
        events={[utcEvent]}
        motion={utcBins}
        selection={selection}
        timeConfig={utcConfig}
      />,
    );
    const track = screen.getByRole("slider", { name: /Motion and events timeline/i });
    mockRect(track);
    expect(screen.getAllByText("12:00 AM", { selector: "span" }).length).toBeGreaterThanOrEqual(2);
    for (const label of ["6:00 AM", "12:00 PM", "6:00 PM"]) {
      expect(screen.getByText(label, { selector: "span" })).toBeInTheDocument();
    }
    expect(screen.queryByText("24:00", { selector: "span" })).toBeNull();
    expect(screen.getByRole("button", { name: "Event person at 1:15:00 PM" })).toBeInTheDocument();

    const x = ((13 * 3600 + 7 * 60) / 86400) * 1000;
    fireEvent.pointerMove(track, { clientX: x, clientY: 30, pointerId: 1 });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("1:05 PM – 1:10 PM");
    expect(tip).toHaveTextContent("motion on cam0");

    fireEvent.pointerDown(track, { clientX: x, clientY: 30, pointerId: 1, button: 0 });
    fireEvent.pointerUp(track, { clientX: x, clientY: 30, pointerId: 1, button: 0 });
    expect(track).toHaveAttribute("aria-valuetext", "1:07 PM");
    expect(track).toHaveAttribute("aria-valuenow", String(13 * 3600 + 7 * 60));
    expect(screen.getByText("Cursor 1:07:00 PM")).toBeInTheDocument();
    expect(screen.getByText("1:07:00 PM", { selector: "div" })).toBeInTheDocument();
    expect(screen.getByText("1:05:00 PM – 1:10:00 PM · 5m 0s")).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Timeline overview" })).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("1:07:00 PM"),
    );
  });
});

describe("Timeline states", () => {
  it("shows loading and empty messages without removing the slider", () => {
    const { rerender } = render(
      <Timeline from={from} before={before} events={[]} motion={[]} loading emptyMessage="Nothing here." />,
    );
    expect(screen.getByRole("slider", { name: /Motion and events timeline/i })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading timeline…");
    expect(screen.queryByText("Nothing here.")).toBeNull();

    rerender(<Timeline from={from} before={before} events={[]} motion={[]} emptyMessage="Nothing here." />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Nothing here.")).toBeInTheDocument();

    rerender(<Timeline from={from} before={before} events={events} motion={bins} emptyMessage="Nothing here." />);
    expect(screen.queryByText("Nothing here.")).toBeNull();
  });

  it("renders without optional motion or recordings", () => {
    render(<Timeline from={from} before={before} events={events} variant="events" ariaLabel="Events timeline" />);
    expect(document.querySelectorAll(".review-bar")).toHaveLength(0);
    const legend = document.querySelector(".timeline-legend") as HTMLElement;
    expect(within(legend).queryByText("Motion")).toBeNull();
    expect(within(legend).getByText("Event")).toBeInTheDocument();
  });
});
