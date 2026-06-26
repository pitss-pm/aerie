import { describe, expect, it } from "vitest";
import { dateOf, durationOf, durationText, lasted, percent, timeOf } from "./format";

describe("event format helpers", () => {
  it("formats scores as whole percentages", () => {
    expect(percent(0.92)).toBe("92%");
    expect(percent(0.004)).toBe("0%");
    expect(percent(1)).toBe("100%");
  });

  it("formats durations in the shortest round terms", () => {
    expect(lasted(0)).toBe("0s");
    expect(lasted(4.6)).toBe("5s");
    expect(lasted(65)).toBe("1m 5s");
    expect(lasted(3600)).toBe("1h 0m");
    expect(lasted(7325)).toBe("2h 2m");
  });

  it("gives a duration only for finished events", () => {
    expect(durationOf({ start_time: 100, end_time: 112 })).toBe(12);
    expect(durationOf({ start_time: 100, end_time: null })).toBeUndefined();
    expect(durationOf({ start_time: 100 })).toBeUndefined();
    expect(durationText({ start_time: 100, end_time: 165 })).toBe("1m 5s");
    expect(durationText({ start_time: 100, end_time: null })).toBe("ongoing");
    // Clock skew never shows a negative duration.
    expect(durationOf({ start_time: 100, end_time: 90 })).toBe(0);
  });

  it("formats local times and dates", () => {
    const t = 1_700_000_000;
    expect(timeOf(t)).toBe(new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    expect(dateOf(t)).toBe(
      new Date(t * 1000).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }),
    );
  });
});
