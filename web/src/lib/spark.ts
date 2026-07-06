// Time-series sparkline geometry, kept pure so it can be tested without a DOM.
export type SparkGeometry = {
  line: string;
  area: string;
  last: { x: number; y: number };
  min: number;
  max: number;
  points: number;
  firstValue: number;
  lastValue: number;
};

export type SparkOptions = {
  width?: number;
  height?: number;
  pad?: number;
  min?: number;
  max?: number;
};

export const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// sparklinePath turns values (oldest first, null/undefined for gaps or unknown)
// into SVG paths in a width x height box. It returns null when there is
// nothing numeric to draw.
export function sparklinePath(values: (number | null | undefined)[], opts: SparkOptions = {}): SparkGeometry | null {
  const width = opts.width ?? 100;
  const height = opts.height ?? 32;
  const pad = opts.pad ?? 3;
  const clean = values.map((v) => (isNumber(v) ? v : null));
  const nums = clean.filter((v): v is number => v !== null);
  if (nums.length === 0) return null;

  const dataMin = Math.min(...nums);
  const dataMax = Math.max(...nums);
  let min = opts.min ?? dataMin;
  let max = opts.max ?? dataMax;
  if (min > dataMin) min = dataMin;
  if (max < dataMax) max = dataMax;
  if (max <= min) {
    const d = Math.max(Math.abs(min) * 0.05, 1);
    min -= d;
    max += d;
  }

  const usable = Math.max(height - pad * 2, 1);
  const xAt = (i: number) => (clean.length > 1 ? (i / (clean.length - 1)) * width : width / 2);
  const yAt = (v: number) => pad + (1 - (v - min) / (max - min)) * usable;

  let line = "";
  let started = false;
  let first: { x: number; y: number } | undefined;
  let last: { x: number; y: number } | undefined;
  clean.forEach((v, i) => {
    if (v === null) {
      started = false;
      return;
    }
    const p = { x: xAt(i), y: yAt(v) };
    line += `${started ? "L" : "M"}${p.x.toFixed(2)} ${p.y.toFixed(2)} `;
    if (!first) first = p;
    last = p;
    started = true;
  });
  line = line.trim();
  if (!first || !last) return null;

  const base = (height - 0.5).toFixed(2);
  const area = `${line} L${last.x.toFixed(2)} ${base} L${first.x.toFixed(2)} ${base} Z`;
  return {
    line,
    area,
    last,
    min,
    max,
    points: nums.length,
    firstValue: nums[0],
    lastValue: nums[nums.length - 1],
  };
}
