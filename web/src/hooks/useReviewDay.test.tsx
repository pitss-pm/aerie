import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { REVIEW_REFRESH_MS, useReviewDay } from "./useReviewDay";
import type { Event } from "../types";
import type { MotionBin } from "../lib/review";
import { jsonResponse, stubFetch } from "../test/helpers";

function makeEvent(overrides: Partial<Event> & { id: string }): Event {
  return {
    camera: "cam0",
    label: "motion",
    sub_label: null,
    start_time: 1_700_000_000,
    end_time: 1_700_000_100,
    score: 0.5,
    top_score: 0.6,
    stationary: false,
    box: [0, 0, 1, 1],
    zones: [],
    entered_zones: [],
    has_clip: false,
    has_snapshot: true,
    ...overrides,
  };
}

const BINS: MotionBin[] = [
  { start_time: 1_700_000_000, motion: 50, camera: "cam0" },
  { start_time: 1_700_000_300, motion: 20, camera: "cam1" },
];

function Harness({
  range,
  refreshMs,
}: {
  range: { key: string; from: number; before: number };
  refreshMs: number;
}) {
  const { events, motion, newEventCount, acknowledgeNewEvents } = useReviewDay(range, [], [], { refreshMs });
  return (
    <div>
      <div data-testid="events">
        {events.data
          ? events.data.map((e) => `${e.id}:${e.end_time ?? "ongoing"}`).join(",")
          : events.error
            ? `error:${events.error}`
            : "loading"}
      </div>
      <div data-testid="motion">
        {motion.data ? motion.data.length : motion.error ? `error:${motion.error}` : "loading"}
      </div>
      <div data-testid="new">{newEventCount}</div>
      <button onClick={acknowledgeNewEvents}>ack</button>
      <button onClick={events.reload}>reload</button>
    </div>
  );
}

const RANGE = { key: "day:2026-12-22", from: 1_700_000_000 - 3600, before: 1_700_000_000 + 3600 };

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useReviewDay", () => {
  it("requests the full 500 event limit and polls events and motion while visible", async () => {
    let eventCalls = 0;
    let motionCalls = 0;
    const ongoing = makeEvent({ id: "ev-1", end_time: null });
    const ended = makeEvent({ id: "ev-1", end_time: 1_700_000_120 });
    const fresh = makeEvent({ id: "ev-new", start_time: 1_700_000_500, end_time: null });
    const fetchMock = stubFetch((url) => {
      if (url.startsWith("/api/events?")) {
        eventCalls += 1;
        return jsonResponse(eventCalls === 1 ? [ongoing] : [ended, fresh]);
      }
      if (url.startsWith("/api/review/activity/motion?")) {
        motionCalls += 1;
        return jsonResponse(BINS);
      }
      throw new Error(`unexpected request ${url}`);
    });

    render(<Harness range={RANGE} refreshMs={REVIEW_REFRESH_MS} />);
    await flush();
    expect(screen.getByTestId("events")).toHaveTextContent("ev-1:ongoing");
    expect(screen.getByTestId("motion")).toHaveTextContent("2");
    expect(screen.getByTestId("new")).toHaveTextContent("0");

    // The first request asks for all 500 events in the range (no 100 cap).
    const eventUrl = String(fetchMock.mock.calls.find(([u]) => String(u).startsWith("/api/events?"))![0]);
    expect(eventUrl).toContain("limit=500");
    expect(eventUrl).toContain(`after=${RANGE.from}`);
    expect(eventUrl).toContain(`before=${RANGE.before}`);
    const motionUrl = String(fetchMock.mock.calls.find(([u]) => String(u).startsWith("/api/review/activity/motion?"))![0]);
    expect(motionUrl).toContain(`after=${RANGE.from}`);
    expect(motionUrl).toContain(`before=${RANGE.before}`);
    expect(motionUrl).toContain("scale=300");

    // One refresh interval later both requests fire again without a manual
    // reload: the ongoing event becomes ended, the new event appears and the
    // New Items To Review count rises.
    await flush(REVIEW_REFRESH_MS);
    expect(eventCalls).toBe(2);
    expect(motionCalls).toBe(2);
    expect(screen.getByTestId("events")).toHaveTextContent("ev-1:1700000120,ev-new:ongoing");
    expect(screen.getByTestId("new")).toHaveTextContent("1");

    // Acknowledging clears the banner count; a manual reload keeps working
    // and does not re-report events already seen.
    fireEvent.click(screen.getByRole("button", { name: "ack" }));
    expect(screen.getByTestId("new")).toHaveTextContent("0");
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    await flush();
    expect(eventCalls).toBe(3);
    expect(screen.getByTestId("new")).toHaveTextContent("0");
    expect(screen.getByTestId("events")).toHaveTextContent("ev-1:1700000120,ev-new:ongoing");
  });

  it("skips polling ticks while the tab is hidden and refreshes when it becomes visible", async () => {
    let eventCalls = 0;
    stubFetch((url) => {
      if (url.startsWith("/api/events?")) {
        eventCalls += 1;
        return jsonResponse([makeEvent({ id: "ev-1" })]);
      }
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse(BINS);
      throw new Error(`unexpected request ${url}`);
    });

    render(<Harness range={RANGE} refreshMs={REVIEW_REFRESH_MS} />);
    await flush();
    expect(eventCalls).toBe(1);

    const hidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    await flush(REVIEW_REFRESH_MS * 2);
    expect(eventCalls).toBe(1);

    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(eventCalls).toBe(2);

    if (hidden) Object.defineProperty(document, "hidden", hidden);
  });
});
