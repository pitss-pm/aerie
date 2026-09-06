import { describe, expect, it } from "vitest";
import { CHART_H, CHART_W, CHART_WINDOW_MS, chartWindow, chartX, chartY, nearestSample, networkTop, seriesPath } from "./chart";
import type { Sample } from "./tracking";

const T0 = 1_700_000_000_000;
const samples: Sample[] = [
  { at: T0, cpu: 10, in: 100_000, out: 50_000 },
  { at: T0 + 150_000, cpu: null, in: 200_000, out: 80_000 },
  { at: T0 + 300_000, cpu: 30, in: 300_000, out: 90_000 },
];

describe("chart geometry", () => {
  it("maps the 5-minute window onto the chart width", () => {
    expect(chartX(T0, T0)).toBe(0);
    expect(chartX(T0 + 300_000, T0)).toBe(CHART_W);
    expect(chartX(T0 + 150_000, T0)).toBe(CHART_W / 2);
  });

  it("maps values onto the chart height with a small margin", () => {
    expect(chartY(0, 100)).toBe(CHART_H - 3);
    expect(chartY(100, 100)).toBe(3);
    expect(chartY(50, 100)).toBe((CHART_H - 3 + 3) / 2);
  });
});

describe("seriesPath", () => {
  it("draws each series at the sample's real time and skips missing values", () => {
    expect(seriesPath(samples, "cpu", T0, 100)).toBe("M0.0 37.2L300.0 29.6");
    expect(seriesPath(samples, "in", T0, 400_000)).toBe("M0.0 31.5L150.0 22.0L300.0 12.5");
  });

  it("is empty when no sample has a value", () => {
    expect(seriesPath([], "cpu", T0, 100)).toBe("");
    expect(seriesPath([{ at: T0, cpu: null, in: 0, out: 0 }], "cpu", T0, 100)).toBe("");
  });
});

describe("chartWindow", () => {
  it("is always the fixed five minutes ending now", () => {
    expect(chartWindow([], T0)).toEqual({ t0: T0 - CHART_WINDOW_MS, t1: T0 });
    expect(chartWindow([{ at: T0, cpu: 1, in: 0, out: 0 }], T0)).toEqual({ t0: T0 - CHART_WINDOW_MS, t1: T0 });
    const fresh: Sample[] = [
      { at: T0 - 20_000, cpu: 1, in: 0, out: 0 },
      { at: T0, cpu: 2, in: 0, out: 0 },
    ];
    expect(chartWindow(fresh, T0)).toEqual({ t0: T0 - CHART_WINDOW_MS, t1: T0 });
    const old: Sample[] = [
      { at: T0 - 600_000, cpu: 1, in: 0, out: 0 },
      { at: T0, cpu: 2, in: 0, out: 0 },
    ];
    expect(chartWindow(old, T0)).toEqual({ t0: T0 - CHART_WINDOW_MS, t1: T0 });
  });

  it("keeps early samples in the right-hand part of the chart", () => {
    const early: Sample[] = [
      { at: T0 - 20_000, cpu: 0, in: 0, out: 0 },
      { at: T0, cpu: 50, in: 0, out: 0 },
    ];
    const now = T0;
    const w = chartWindow(early, now);
    expect(w).toEqual({ t0: T0 - CHART_WINDOW_MS, t1: T0 });
    expect(chartX(early[0].at, w.t0, w.t1)).toBeCloseTo(280, 1);
    expect(chartX(early[1].at, w.t0, w.t1)).toBeCloseTo(300, 1);
    expect(seriesPath(early, "cpu", w.t0, 100, w.t1)).toBe("M280.0 41.0L300.0 22.0");
  });
});

describe("nearestSample", () => {
  it("picks the sample closest in time", () => {
    expect(nearestSample(samples, T0 + 10_000)).toBe(samples[0]);
    expect(nearestSample(samples, T0 + 140_000)).toBe(samples[1]);
    expect(nearestSample(samples, T0 + 290_000)).toBe(samples[2]);
    expect(nearestSample([], T0)).toBeUndefined();
  });
});

describe("networkTop", () => {
  it("scales with the busiest sample and never drops below 110 KB/s", () => {
    expect(networkTop([])).toBeCloseTo(110_000);
    expect(networkTop(samples)).toBeCloseTo(330_000);
    expect(networkTop([{ at: T0, cpu: 0, in: 1_000_000, out: 2_000_000 }])).toBeCloseTo(2_200_000);
  });
});
