// PlaybackHours is the day at a glance: one cell per real hour of the day,
// colored by how much was recorded, with markers for motion and events.
// Picking an hour plays it. On clock-change days there are 23 or 25 cells, so
// the cell position and the local wall clock hour are tracked separately.

import { useMemo } from "react";
import { Tooltip, theme } from "antd";
import {
  hourOf,
  hourSpanLabels,
  length,
  type HourSpan,
  type PlaybackClock,
  type SummaryHour,
} from "../lib/playback";

type Props = {
  hours: SummaryHour[];
  selectedHour: number | null;
  onPick: (hour: number) => void;
  /** The real hour cells of the selected day; 24 synthetic ones without. */
  spans?: HourSpan[];
  clock?: PlaybackClock;
  /** Timezone the spans were built for, used when clock has none. */
  timezone?: string;
  loading?: boolean;
};

type Cell = { index: number; key: string; rangeLabel: string };

const pad = (h: number) => `${String(h).padStart(2, "0")}:00`;

export default function PlaybackHours({ hours, selectedHour, onPick, spans, clock, timezone, loading }: Props) {
  const { token } = theme.useToken();
  const byHour = useMemo(() => {
    const map = new Map<string, SummaryHour>();
    for (const h of hours) map.set(h.hour, h);
    return map;
  }, [hours]);

  const cells = useMemo<Cell[]>(() => {
    if (spans && spans.length > 0) {
      const labels = hourSpanLabels(spans, clock, timezone);
      const totals = new Map<number, number>();
      for (const s of spans) totals.set(s.hour, (totals.get(s.hour) ?? 0) + 1);
      const seen = new Map<number, number>();
      return spans.map((span, i) => {
        const total = totals.get(span.hour) ?? 1;
        const occurrence = (seen.get(span.hour) ?? 0) + 1;
        seen.set(span.hour, occurrence);
        const suffix = total > 1 ? (occurrence === 1 ? " (first)" : " (second)") : "";
        const rangeLabel = `${labels[i].start} – ${labels[i].end}${suffix}`;
        return { index: span.index, key: span.key, rangeLabel };
      });
    }
    return Array.from({ length: 24 }, (_, hour) => ({
      index: hour,
      key: String(hour).padStart(2, "0"),
      rangeLabel: `${pad(hour)} – ${pad(hour + 1)}`,
    }));
  }, [spans, clock, timezone]);

  const ticks = useMemo(() => {
    if (!spans || spans.length === 0) {
      return [0, 6, 12, 18, 24].map((h) => ({ key: `h${h}`, left: (h / 24) * 100, label: pad(h) }));
    }
    const start = spans[0].from;
    const end = spans[spans.length - 1].to;
    const total = Math.max(1, end - start);
    const indexes = [0, Math.min(6, spans.length - 1), Math.min(12, spans.length - 1), Math.min(18, spans.length - 1)];
    const out = indexes.map((i) => ({
      key: `s${i}`,
      left: ((spans[i].from - start) / total) * 100,
      label: hourOf(spans[i].from, clock),
    }));
    out.push({ key: "end", left: 100, label: clock?.hour12 ? hourOf(end, clock) : "24:00" });
    return out;
  }, [spans, clock]);

  return (
    <div>
      <style>{`
        .pb-hour { transition: filter .15s ease; }
        .pb-hour:hover { filter: brightness(1.12); }
        .pb-hour:focus-visible { outline: 2px solid ${token.colorPrimary}; outline-offset: 1px; }
        .pb-hour:disabled { cursor: progress; }
      `}</style>
      <div
        role="group"
        aria-label="Recording availability by hour"
        aria-busy={loading ? "true" : undefined}
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${Math.max(cells.length, 1)}, minmax(0, 1fr))`,
          gap: 2,
          opacity: loading ? 0.6 : 1,
        }}
      >
        {cells.map((cell) => {
          const info = byHour.get(cell.key);
          const duration = info?.duration ?? 0;
          const motion = info?.motion ?? 0;
          const events = info?.events ?? 0;
          const active = selectedHour === cell.index;
          const label = `${cell.rangeLabel}: ${duration > 0 ? `${length(duration)} recorded` : "no recordings"}${
            motion > 0 ? `, ${motion} motion` : ""
          }${events > 0 ? `, ${events} ${events === 1 ? "event" : "events"}` : ""}`;
          const fill = Math.max(15, Math.min(100, (duration / 3600) * 100));
          return (
            <Tooltip
              key={cell.index}
              title={
                <div>
                  <div>{cell.rangeLabel}</div>
                  <div style={{ opacity: 0.8 }}>{duration > 0 ? `${length(duration)} recorded` : "No recordings"}</div>
                  {motion > 0 && <div style={{ opacity: 0.8 }}>{motion} motion</div>}
                  {events > 0 && <div style={{ opacity: 0.8 }}>{events} events</div>}
                </div>
              }
            >
              <button
                type="button"
                className="pb-hour"
                aria-label={label}
                aria-pressed={active}
                disabled={loading}
                onClick={() => onPick(cell.index)}
                style={{
                  position: "relative",
                  height: 36,
                  padding: 0,
                  border: active ? `1px solid ${token.colorPrimary}` : `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: 4,
                  background: token.colorFillQuaternary,
                  cursor: loading ? "progress" : "pointer",
                  overflow: "hidden",
                  minWidth: 0,
                }}
              >
                {duration > 0 && (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      bottom: 0,
                      height: `${fill}%`,
                      background: token.colorPrimary,
                      opacity: active ? 0.85 : 0.5,
                      borderRadius: 2,
                    }}
                  />
                )}
                {motion > 0 && (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      left: 2,
                      top: 2,
                      width: 5,
                      height: 5,
                      borderRadius: "50%",
                      background: token.colorWarning,
                    }}
                  />
                )}
                {events > 0 && (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      right: 2,
                      top: 2,
                      width: 5,
                      height: 5,
                      borderRadius: "50%",
                      background: token.colorError,
                    }}
                  />
                )}
              </button>
            </Tooltip>
          );
        })}
      </div>
      <div style={{ position: "relative", height: 16, marginTop: 4 }}>
        {ticks.map((tick, i) => (
          <span
            key={tick.key}
            aria-hidden
            style={{
              position: "absolute",
              left: `${tick.left}%`,
              transform: i === 0 ? undefined : i === ticks.length - 1 ? "translateX(-100%)" : "translateX(-50%)",
              fontSize: 11,
              color: token.colorTextTertiary,
              whiteSpace: "nowrap",
            }}
          >
            {tick.label}
          </span>
        ))}
      </div>
    </div>
  );
}
