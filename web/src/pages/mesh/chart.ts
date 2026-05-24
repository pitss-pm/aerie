// Geometry and sampling for the node cards' 5-minute sparkline charts.
import type { Sample } from "./tracking";

export const CHART_W = 300;
export const CHART_H = 44;
export const CHART_WINDOW_MS = 300_000;

export type SeriesKey = "cpu" | "in" | "out";

export type Series = {
  key: SeriesKey;
  color: string;
  name: string;
};

// chartX places a sample time between the window's start t0 and end t1. When
// t1 is left out the window is the full five minutes from t0.
export const chartX = (at: number, t0: number, t1 = t0 + CHART_WINDOW_MS) =>
  ((at - t0) / Math.max(t1 - t0, 1)) * CHART_W;

export const chartY = (v: number, top: number) => CHART_H - 3 - (v / top) * (CHART_H - 6);

// chartWindow picks the time span a chart covers: the samples collected so
// far (up to five minutes), so a freshly opened page shows a readable line
// straight away instead of a sliver at the right edge.
export function chartWindow(points: Sample[], now: number): { t0: number; t1: number } {
  const t1 = now;
  const oldest = points.length ? Math.min(...points.map((p) => p.at)) : now;
  const t0 = Math.max(now - CHART_WINDOW_MS, Math.min(oldest, now));
  return { t0: t0 < now ? t0 : now - CHART_WINDOW_MS, t1 };
}

// seriesPath draws the points that have a value for the series, using each
// point's real time on the x axis.
export function seriesPath(points: Sample[], key: SeriesKey, t0: number, top: number, t1 = t0 + CHART_WINDOW_MS): string {
  return points
    .filter((p) => p[key] !== null && Number.isFinite(p[key]))
    .map((p, i) => `${i ? "L" : "M"}${chartX(p.at, t0, t1).toFixed(1)} ${chartY(p[key] as number, top).toFixed(1)}`)
    .join("");
}

// nearestSample picks the chart sample closest in time to `at`.
export function nearestSample(points: Sample[], at: number): Sample | undefined {
  let best: Sample | undefined;
  let bestGap = Infinity;
  for (const p of points) {
    const gap = Math.abs(p.at - at);
    if (gap < bestGap) {
      best = p;
      bestGap = gap;
    }
  }
  return best;
}

// networkTop scales the network chart so the busiest sample fits with a
// little headroom, and never below 110 KB/s.
export function networkTop(points: Sample[]): number {
  return Math.max(1e5, ...points.map((p) => Math.max(p.in, p.out))) * 1.1;
}
