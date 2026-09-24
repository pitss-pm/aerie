import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import dayjs from "dayjs";
import PlaybackTimeline from "./PlaybackTimeline";
import { stubAntdEnvironment } from "../test/helpers";
import { dayBounds, timeOf, type EventMark, type MotionBin, type Recording } from "../lib/playback";

const from = dayjs("2026-12-22 00:00:00").unix();
const before = from + 24 * 3600;

const recordings: Recording[] = [
  { id: "a", start_time: from + 10 * 3600, end_time: from + 11 * 3600, duration: 3600, segment_size: 10, motion: 3, objects: 0 },
  { id: "b", start_time: from + 12 * 3600, end_time: from + 12.5 * 3600, duration: 1800, segment_size: 5, motion: 0, objects: 0 },
];
const motion: MotionBin[] = [{ start_time: from + 10 * 3600 + 300, motion: 80, camera: "front" }];
const events: EventMark[] = [{ start_time: from + 10 * 3600 + 600, label: "person" }];

function setup(overrides: Partial<Parameters<typeof PlaybackTimeline>[0]> = {}) {
  const props = {
    from,
    before,
    recordings,
    motion,
    events,
    cursor: null as number | null,
    selection: null as { from: number; to: number } | null,
    onSeek: vi.fn(),
    onMoveCursor: vi.fn(),
    onSelectRange: vi.fn(),
    onClearSelection: vi.fn(),
    ...overrides,
  };
  render(<PlaybackTimeline {...props} />);
  const track = screen.getByRole("slider", { name: "Recording timeline" });
  track.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 1000, height: 92, right: 1000, bottom: 92, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  return { ...props, track };
}

const pointer = (type: string, clientX: number, clientY = 0) =>
  new MouseEvent(type, { clientX, clientY, bubbles: true, cancelable: true, button: 0 });

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PlaybackTimeline", () => {
  it("shows the legend, ticks, event markers and no selection yet", () => {
    setup();

    expect(screen.getByText("Recording")).toBeInTheDocument();
    expect(screen.getByText("Motion")).toBeInTheDocument();
    expect(screen.getByText("Event")).toBeInTheDocument();
    for (const label of ["00:00", "06:00", "12:00", "18:00", "24:00"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: `Event person at ${timeOf(events[0].start_time)}` })).toBeInTheDocument();
    const track = screen.getByRole("slider", { name: "Recording timeline" });
    expect(track).toHaveAttribute("aria-valuetext", "No time selected");
    expect(track).toHaveAttribute("aria-valuemin", String(from));
    expect(track).toHaveAttribute("aria-valuemax", String(before));
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
  });

  it("seeks to the clicked time", () => {
    const { track, onSeek, onSelectRange } = setup();

    fireEvent(track, pointer("pointerdown", 500));
    fireEvent(track, pointer("pointerup", 500));

    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(from + 12 * 3600);
    expect(onSelectRange).not.toHaveBeenCalled();
  });

  it("drags to select a range and shows it while dragging", () => {
    const { track, onSeek, onSelectRange } = setup();

    fireEvent(track, pointer("pointerdown", 250));
    fireEvent(track, pointer("pointermove", 750));
    expect(screen.getByText("06:00:00 – 18:00:00")).toBeInTheDocument();
    fireEvent(track, pointer("pointerup", 750));

    expect(onSelectRange).toHaveBeenCalledWith({ from: from + 6 * 3600, to: from + 18 * 3600 });
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("treats a tiny drag as a click", () => {
    const { track, onSeek, onSelectRange } = setup();

    fireEvent(track, pointer("pointerdown", 500));
    fireEvent(track, pointer("pointermove", 501));
    fireEvent(track, pointer("pointerup", 501));

    expect(onSelectRange).not.toHaveBeenCalled();
    expect(onSeek).toHaveBeenCalledWith(from + 12 * 3600);
  });

  it("shows the selected range and clears it", () => {
    const selection = { from: from + 2 * 3600, to: from + 3 * 3600 };
    const { onClearSelection } = setup({ selection });

    expect(screen.getByTestId("timeline-selection")).toBeInTheDocument();
    expect(screen.getByText("02:00:00 – 03:00:00 · 1h 0m")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Clear selection/ }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("moves the cursor with the keyboard and seeks with Enter", () => {
    const cursor = from + 3600;
    const { track, onSeek, onMoveCursor, onClearSelection } = setup({ cursor, selection: { from, to: cursor } });

    expect(track).toHaveAttribute("aria-valuetext", `${timeOf(cursor)}, no recording`);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(onMoveCursor).toHaveBeenLastCalledWith(cursor + 60);
    fireEvent.keyDown(track, { key: "ArrowLeft", shiftKey: true });
    expect(onMoveCursor).toHaveBeenLastCalledWith(cursor - 300);
    fireEvent.keyDown(track, { key: "PageDown" });
    expect(onMoveCursor).toHaveBeenLastCalledWith(cursor + 3600);
    fireEvent.keyDown(track, { key: "PageUp" });
    expect(onMoveCursor).toHaveBeenLastCalledWith(cursor - 3600);
    fireEvent.keyDown(track, { key: "Home" });
    expect(onMoveCursor).toHaveBeenLastCalledWith(from);
    fireEvent.keyDown(track, { key: "End" });
    expect(onMoveCursor).toHaveBeenLastCalledWith(before);
    fireEvent.keyDown(track, { key: "Enter" });
    expect(onSeek).toHaveBeenCalledWith(cursor);
    fireEvent.keyDown(track, { key: "Escape" });
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("does not clear when Escape is pressed without a selection", () => {
    const { track, onClearSelection } = setup();
    fireEvent.keyDown(track, { key: "Escape" });
    expect(onClearSelection).not.toHaveBeenCalled();
  });

  it("shows the cursor and its wall clock time", () => {
    const cursor = from + 10 * 3600 + 60;
    const { track } = setup({ cursor });

    expect(track).toHaveAttribute("aria-valuetext", `${timeOf(cursor)}, recorded`);
    expect(screen.getByTestId("timeline-cursor")).toBeInTheDocument();
    expect(screen.getByText(`Cursor ${timeOf(cursor)}`)).toBeInTheDocument();
    expect(screen.getByText(timeOf(cursor), { selector: "div" })).toBeInTheDocument();
  });

  it("seeks to an event when its marker is clicked", () => {
    const { onSeek } = setup();
    fireEvent.click(screen.getByRole("button", { name: `Event person at ${timeOf(events[0].start_time)}` }));
    expect(onSeek).toHaveBeenCalledWith(events[0].start_time);
  });

  it("shows recording details in the hover tooltip", () => {
    const { track } = setup();

    fireEvent(track, pointer("pointermove", (10 / 24) * 1000));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("10:00:00 · Recording · 1h 0m · motion 3");

    fireEvent.pointerLeave(track);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("says when the hovered time has no recording", () => {
    const { track } = setup();

    fireEvent(track, pointer("pointermove", (2 / 24) * 1000));
    expect(screen.getByRole("tooltip")).toHaveTextContent("02:00:00 · No recording");
  });

  it("redos labels and aria text into the configured 12 hour clock", () => {
    const cursor = from + 10 * 3600 + 600;
    const { track } = setup({
      clock: { hour12: true },
      cursor,
      selection: { from: from + 10 * 3600, to: cursor },
    });

    expect(screen.getByText("Cursor 10:10:00 AM")).toBeInTheDocument();
    expect(screen.getByText("10:10:00 AM", { selector: "div" })).toBeInTheDocument();
    expect(track).toHaveAttribute("aria-valuetext", "10:10:00 AM, recorded");
    expect(screen.getByRole("button", { name: "Event person at 10:10:00 AM" })).toBeInTheDocument();
    expect(screen.getByText("10:00:00 AM – 10:10:00 AM · 10m 0s")).toBeInTheDocument();
    // Tick labels switch to AM/PM too.
    expect(screen.getByText("12:00 PM")).toBeInTheDocument();
  });

  it("redos timeline times into the configured timezone", () => {
    const cursor = from + 10 * 3600 + 600;
    const clock = { hour12: false, timezone: "UTC" };
    setup({ clock, cursor });
    const expected = timeOf(cursor, clock);
    expect(screen.getByText(`Cursor ${expected}`)).toBeInTheDocument();
    expect(screen.getByText(expected, { selector: "div" })).toBeInTheDocument();
  });

  it("formats ruler ticks in the configured timezone, keeping 24:00 at the day end", () => {
    const [utcFrom, utcBefore] = dayBounds("2026-12-22", "UTC");
    const utcRec = [
      { id: "u", start_time: utcFrom + 10 * 3600, end_time: utcFrom + 10.5 * 3600, duration: 1800, segment_size: 5, motion: 2, objects: 0 },
    ];
    // setup renders; inspect the day-wide ruler ticks (density 6 in jsdom).
    setup({ from: utcFrom, before: utcBefore, recordings: utcRec, motion: [], events: [], clock: { hour12: false, timezone: "UTC" } });
    expect([...document.querySelectorAll(".timeline-tick-label")].map((e) => e.textContent)).toEqual([
      "00:00",
      "06:00",
      "12:00",
      "18:00",
      "24:00",
    ]);
    cleanup();
    setup({ from: utcFrom, before: utcBefore, recordings: utcRec, motion: [], events: [], clock: { hour12: true, timezone: "UTC" } });
    expect([...document.querySelectorAll(".timeline-tick-label")].map((e) => e.textContent)).toEqual([
      "12:00 AM",
      "06:00 AM",
      "12:00 PM",
      "06:00 PM",
      "12:00 AM",
    ]);
  });

  it("reports scrubbing while the handlebar moves and seeks only on release", () => {
    const cursor = from + 10 * 3600;
    const onScrubbing = vi.fn();
    const { track, onSeek } = setup({ cursor, onScrubbing });

    fireEvent(track, pointer("pointerdown", (10 / 24) * 1000, 10));
    fireEvent(track, pointer("pointermove", (10.25 / 24) * 1000, 10));
    expect(onScrubbing).toHaveBeenCalledWith(true, from + 10 * 3600 + 900);
    expect(onSeek).not.toHaveBeenCalled();

    fireEvent(track, pointer("pointerup", (10.25 / 24) * 1000, 10));
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(from + 10 * 3600 + 900);
    expect(onScrubbing).toHaveBeenLastCalledWith(false, null);
  });
});
