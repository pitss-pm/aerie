// A small, dependency-free sparkline that draws one or more series with a
// shared scale. Unknown samples are gaps, and an all-unknown series shows an
// honest placeholder instead of a made-up line. Charts are keyboard-focusable
// and show a hover/focus readout with the nearest sample's time and values.
import { useId, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { theme } from "antd";
import { isNumber, sparklinePath } from "../../lib/spark";

export type SparkSeries = {
  name?: string;
  values: (number | null | undefined)[];
  color?: string;
};

type Props = {
  series: SparkSeries[];
  height?: number;
  ariaLabel: string;
  emptyText?: string;
  zeroBased?: boolean;
  times?: (number | null | undefined)[];
  formatValue?: (n: number) => string;
  spanLabel?: string;
  interactive?: boolean;
};

const W = 100;
const H = 32;
const PAD = 4;

const defaultFormat = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export default function Sparkline({
  series,
  height = 44,
  ariaLabel,
  emptyText = "No samples yet",
  zeroBased = true,
  times,
  formatValue,
  spanLabel,
  interactive = true,
}: Props) {
  const { token } = theme.useToken();
  const baseId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const summaryId = `${baseId}-summary`;
  const spanId = `${baseId}-span`;
  const [active, setActive] = useState<number | null>(null);
  const palette = [token.colorPrimary, token.colorInfo, token.colorWarning, token.colorSuccess];
  const colored = series.map((s, i) => ({ ...s, color: s.color ?? palette[i % palette.length] }));
  const visible = colored.filter((s) => s.values.some(isNumber));
  const all = visible.flatMap((s) => s.values.filter(isNumber));

  if (all.length === 0) {
    return (
      <div
        className="sys-spark-empty"
        role="img"
        aria-label={ariaLabel}
        style={{ height, background: token.colorFillQuaternary, color: token.colorTextTertiary }}
      >
        {emptyText}
      </div>
    );
  }

  const fmt = formatValue ?? defaultFormat;
  const dataMin = Math.min(...all);
  const dataMax = Math.max(...all);
  const min = zeroBased && dataMin >= 0 ? 0 : dataMin;
  let max = dataMax;
  if (max <= min) max = min + Math.max(Math.abs(min) * 0.25, 1);
  else max = max + (max - min) * 0.12;

  const drawn = visible
    .map((s) => ({ series: s, geo: sparklinePath(s.values, { width: W, height: H, pad: PAD, min, max }) }))
    .filter((d): d is { series: (typeof visible)[number]; geo: NonNullable<ReturnType<typeof sparklinePath>> } => d.geo !== null);

  const count = Math.max(...visible.map((s) => s.values.length), times?.length ?? 0, 1);
  const activeIndex = active === null ? null : Math.max(0, Math.min(count - 1, active));
  const lastKnownIndex = (() => {
    for (let i = count - 1; i >= 0; i--) {
      if (visible.some((s) => isNumber(s.values[i]))) return i;
    }
    return count - 1;
  })();

  const activeTime =
    activeIndex !== null && times && isNumber(times[activeIndex])
      ? new Date(times[activeIndex] as number).toLocaleTimeString()
      : undefined;
  const activeValues = activeIndex === null
    ? []
    : visible.map((s) => {
        const v = s.values[activeIndex];
        const text = isNumber(v) ? fmt(v) : "–";
        return visible.length > 1 && s.name ? `${s.name} ${text}` : text;
      });
  const hasActiveValue = activeIndex !== null && visible.some((s) => isNumber(s.values[activeIndex]));
  const readout = activeIndex !== null && hasActiveValue ? [activeTime, ...activeValues].filter(Boolean).join(" · ") : undefined;
  const showReadout = activeIndex !== null && interactive;

  const summaryParts: string[] = [`min ${fmt(dataMin)}`, `max ${fmt(dataMax)}`];
  const latest = visible.map((s) => {
    for (let i = s.values.length - 1; i >= 0; i--) if (isNumber(s.values[i])) return s.values[i] as number;
    return null;
  });
  if (latest.length === 1 && latest[0] !== null) {
    summaryParts.push(`latest ${fmt(latest[0])}`);
  } else if (latest.length > 1) {
    summaryParts.push(
      `latest ${visible.map((s, i) => `${s.name ? `${s.name} ` : ""}${latest[i] !== null ? fmt(latest[i]!) : "–"}`).join(", ")}`,
    );
  }
  const summaryText = summaryParts.join(" · ");

  const pick = (clientX: number, el: Element) => {
    if (!interactive) return;
    const rect = el.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 1;
    setActive(Math.round(ratio * (count - 1)));
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => pick(e.clientX, e.currentTarget);
  const onFocus = () => {
    if (interactive) setActive((cur) => cur ?? lastKnownIndex);
  };
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const cur = active ?? lastKnownIndex;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActive(Math.max(0, cur - 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setActive(Math.min(count - 1, cur + 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(count - 1);
    } else if (e.key === "Escape") {
      setActive(null);
    }
  };

  const xAt = (i: number) => (count > 1 ? (i / (count - 1)) * W : W / 2);
  const yAt = (v: number) => PAD + (1 - (v - min) / (max - min)) * (H - PAD * 2);
  const activeX = activeIndex !== null ? xAt(activeIndex) : null;

  const describedBy = [spanLabel ? spanId : null, summaryId].filter(Boolean).join(" ");

  return (
    <div className="sys-spark-wrap">
      {(visible.length > 1 || spanLabel) && (
        <div className="sys-spark-head" style={{ color: token.colorTextSecondary }}>
          {visible.length > 1 && (
            <div className="sys-spark-legend">
              {visible.map((s, i) =>
                s.name ? (
                  <span key={`${s.name}-${i}`} className="sys-spark-key">
                    <i style={{ background: s.color }} />
                    {s.name}
                  </span>
                ) : null,
              )}
            </div>
          )}
          {spanLabel ? (
            <span className="sys-spark-span" id={spanId}>
              {spanLabel}
            </span>
          ) : null}
        </div>
      )}
      <div className="sys-spark" style={{ height }}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={ariaLabel}
          aria-describedby={describedBy}
          tabIndex={interactive ? 0 : undefined}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setActive(null)}
          onFocus={onFocus}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          <defs>
            {drawn.map((d, i) => (
              <linearGradient key={i} id={`${baseId}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={d.series.color} stopOpacity={0.3} />
                <stop offset="100%" stopColor={d.series.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          {drawn.map((d, i) => (
            <g key={i}>
              <path d={d.geo.area} fill={`url(#${baseId}-${i})`} />
              <path
                d={d.geo.line}
                fill="none"
                stroke={d.series.color}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
          {activeX !== null && interactive && (
            <line
              x1={activeX}
              y1={0}
              x2={activeX}
              y2={H}
              stroke={token.colorTextTertiary}
              strokeWidth={1}
              strokeDasharray="2 2"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {drawn.map((d, i) => (
          <span
            key={i}
            className="sys-spark-dot"
            style={{
              left: `${d.geo.last.x}%`,
              top: `${(d.geo.last.y / H) * 100}%`,
              background: d.series.color,
              boxShadow: `0 0 0 2px ${token.colorBgContainer}`,
            }}
          />
        ))}
        {activeIndex !== null &&
          interactive &&
          visible.map((s, i) => {
            const v = s.values[activeIndex];
            if (!isNumber(v)) return null;
            return (
              <span
                key={`active-${i}`}
                className="sys-spark-dot sys-spark-active-dot"
                style={{
                  left: `${(xAt(activeIndex) / W) * 100}%`,
                  top: `${(yAt(v) / H) * 100}%`,
                  background: s.color,
                  boxShadow: `0 0 0 2px ${token.colorBgContainer}`,
                }}
              />
            );
          })}
      </div>
      {/* The readout sits below the chart so showing it never shifts the
          chart under the pointer. */}
      {showReadout && readout && (
        <div className="sys-spark-readout" aria-live="polite" style={{ color: token.colorTextSecondary }}>
          {readout}
        </div>
      )}
      <div className="sys-spark-summary" id={summaryId} style={{ color: token.colorTextTertiary }}>
        {summaryText}
      </div>
    </div>
  );
}
