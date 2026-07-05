import { describe, expect, it } from "vitest";
import { sparklinePath } from "./spark";

describe("sparklinePath", () => {
  it("returns null when there is nothing numeric to draw", () => {
    expect(sparklinePath([])).toBeNull();
    expect(sparklinePath([null, undefined, Number.NaN, Number.POSITIVE_INFINITY])).toBeNull();
  });

  it("draws a line, a closed area and remembers the last point", () => {
    const geo = sparklinePath([1, 2, 3], { width: 100, height: 32, pad: 2, min: 0, max: 4 });
    expect(geo).not.toBeNull();
    expect(geo!.line).toBe("M0.00 23.00 L50.00 16.00 L100.00 9.00");
    expect(geo!.area).toBe("M0.00 23.00 L50.00 16.00 L100.00 9.00 L100.00 31.50 L0.00 31.50 Z");
    expect(geo!.last).toEqual({ x: 100, y: 9 });
    expect(geo!.points).toBe(3);
    expect(geo!.firstValue).toBe(1);
    expect(geo!.lastValue).toBe(3);
    expect(geo!.min).toBe(0);
    expect(geo!.max).toBe(4);
  });

  it("breaks the line at gaps while keeping the x positions", () => {
    const geo = sparklinePath([1, null, 3], { width: 100, height: 32, pad: 2, min: 0, max: 4 });
    expect(geo).not.toBeNull();
    expect(geo!.points).toBe(2);
    expect(geo!.line).toBe("M0.00 23.00 M100.00 9.00");
    expect(geo!.last).toEqual({ x: 100, y: 9 });
  });

  it("places a single value in the middle and closes its area", () => {
    const geo = sparklinePath([2], { width: 100, height: 32, pad: 2, min: 0, max: 4 });
    expect(geo).not.toBeNull();
    expect(geo!.line).toBe("M50.00 16.00");
    expect(geo!.area.endsWith("Z")).toBe(true);
    expect(geo!.last).toEqual({ x: 50, y: 16 });
  });

  it("pads a flat series instead of dividing by zero", () => {
    const geo = sparklinePath([5, 5, 5]);
    expect(geo).not.toBeNull();
    expect(geo!.max).toBeGreaterThan(geo!.min);
    expect(geo!.line).not.toContain("NaN");
    expect(geo!.area).not.toContain("NaN");
  });

  it("grows the domain to cover the data even when options are tight", () => {
    const geo = sparklinePath([10, 20], { min: 0, max: 5 });
    expect(geo).not.toBeNull();
    expect(geo!.max).toBeGreaterThanOrEqual(20);
    expect(geo!.line).not.toContain("NaN");
  });
});
