// ReviewTimeline draws the 24 hour day: motion bins as bars, events as markers
// in two lanes and clear hour ticks. Pointer hover shows a crosshair and a
// tooltip; dragging selects a time range that filters the event list; clicking
// a marker jumps to its event card. The timeline is a focusable slider so the
// same work can be done with the keyboard.

import { useCallback, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Grid, Space, Typography, theme } from "antd";
import type { Event } from "../../types";
import { count } from "../../lib/format";
import {
  BIN_SECONDS,
  binWindow,
  clampFraction,
  eventMarkers,
  formatDuration,
  fractionOf,
  hourMinute,
  hourTicks,
  labelColor,
  markerAt,
  motionSlots,
  nearestEventAt,
  normalizeSelection,
  overlapsSelection,
  timeAtFraction,
} from "../../lib/review";
import type { EventMarker, MotionBin, TimeSelection } from "../../lib/review";

const TRACK_HEIGHT = 148;
const BAR_TOP = 8;
const BAR_HEIGHT = 84;
const MARKER_TOP = 98;
const MARKER_HEIGHT = 8;
const MARKER_GAP = 4;
const MARKER_LANES = 2;
const MARKER_HIT_TOP = MARKER_TOP - 4;
const MARKER_HIT_BOTTOM = MARKER_TOP + MARKER_LANES * MARKER_HEIGHT + (MARKER_LANES - 1) * MARKER_GAP + 4;
const DRAG_THRESHOLD_PX = 4;
const MARKER_TOLERANCE_PX = 6;

type HoverState =
  | { kind: "marker"; frac: number; time: number; marker: EventMarker }
  | { kind: "bin"; frac: number; time: number; binIndex: number };

type DragPreview = { anchor: number; current: number; moved: boolean };

type Props = {
  bins: MotionBin[];
  events: Event[];
  from: number;
  before: number;
  selection?: TimeSelection;
  onSelectionChange: (selection: TimeSelection | undefined) => void;
  activeEventId?: string;
  onJumpToEvent: (event: Event) => void;
};

export default function ReviewTimeline({
  bins,
  events,
  from,
  before,
  selection,
  onSelectionChange,
  activeEventId,
  onJumpToEvent,
}: Props) {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ anchor: number; anchorX: number; moved: boolean; candidate?: EventMarker } | null>(null);

  const [hover, setHover] = useState<HoverState>();
  const [drag, setDrag] = useState<DragPreview>();
  const [cursor, setCursor] = useState<number>();
  const [focused, setFocused] = useState(false);
  const [keyboardMode, setKeyboardMode] = useState(false);

  const slots = useMemo(() => motionSlots(bins, from, before, BIN_SECONDS), [bins, from, before]);
  const markers = useMemo(() => eventMarkers(events, from, before, MARKER_LANES), [events, from, before]);
  const ticks = useMemo(() => hourTicks(from, before), [from, before]);

  // Which events start in each bin, for the hover tooltip.
  const eventsByBin = useMemo(() => {
    const out: Event[][] = Array.from({ length: slots.length }, () => []);
    for (const e of events) {
      const i = Math.floor((e.start_time - from) / BIN_SECONDS);
      if (i >= 0 && i < out.length) out[i].push(e);
    }
    return out;
  }, [events, from, slots.length]);

  const markerTolerance = useCallback(
    (width: number) => Math.max(60, (MARKER_TOLERANCE_PX / width) * (before - from)),
    [before, from],
  );

  const hitTest = useCallback(
    (clientX: number, clientY: number): HoverState | undefined => {
      const el = trackRef.current;
      if (!el) return undefined;
      const r = el.getBoundingClientRect();
      if (r.width <= 0) return undefined;
      const frac = clampFraction((clientX - r.left) / r.width);
      const time = timeAtFraction(frac, from, before);
      const y = clientY - r.top;
      if (y >= MARKER_HIT_TOP && y <= MARKER_HIT_BOTTOM) {
        const m = markerAt(markers, time, markerTolerance(r.width));
        if (m) return { kind: "marker", frac, time, marker: m };
      }
      const binIndex = Math.min(slots.length - 1, Math.max(0, Math.floor((time - from) / BIN_SECONDS)));
      return { kind: "bin", frac, time, binIndex };
    },
    [before, from, markers, markerTolerance, slots.length],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    setKeyboardMode(false);
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    const frac = clampFraction((e.clientX - r.left) / r.width);
    const time = timeAtFraction(frac, from, before);
    const y = e.clientY - r.top;
    let candidate: EventMarker | undefined;
    if (y >= MARKER_HIT_TOP && y <= MARKER_HIT_BOTTOM) {
      candidate = markerAt(markers, time, markerTolerance(r.width));
    }
    dragRef.current = { anchor: time, anchorX: e.clientX, moved: false, candidate };
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      /* pointer capture is unavailable in jsdom and older browsers */
    }
    setDrag({ anchor: time, current: time, moved: false });
    const h = hitTest(e.clientX, e.clientY);
    if (h) setHover(h);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    setKeyboardMode(false);
    const el = trackRef.current;
    if (!el) return;
    const h = hitTest(e.clientX, e.clientY);
    if (h) setHover(h);
    const d = dragRef.current;
    if (!d) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    const time = timeAtFraction(clampFraction((e.clientX - r.left) / r.width), from, before);
    if (Math.abs(e.clientX - d.anchorX) > DRAG_THRESHOLD_PX) d.moved = true;
    setDrag({ anchor: d.anchor, current: time, moved: d.moved });
  };

  const finishPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const el = trackRef.current;
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(undefined);
    if (el) {
      try {
        el.releasePointerCapture?.(e.pointerId);
      } catch {
        /* pointer capture is unavailable in jsdom and older browsers */
      }
    }
    if (!d || !el || cancelled) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    const time = timeAtFraction(clampFraction((e.clientX - r.left) / r.width), from, before);
    const moved = d.moved || Math.abs(e.clientX - d.anchorX) > DRAG_THRESHOLD_PX;
    if (moved) {
      onSelectionChange(normalizeSelection(d.anchor, time, from, before));
    } else if (d.candidate) {
      onJumpToEvent(d.candidate.event);
    } else {
      onSelectionChange(binWindow(time, from, before));
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const base = cursor ?? hover?.time ?? from;
    const step = e.shiftKey ? 3600 : BIN_SECONDS;
    switch (e.key) {
      case "ArrowLeft":
      case "ArrowRight": {
        e.preventDefault();
        setKeyboardMode(true);
        const delta = e.key === "ArrowLeft" ? -step : step;
        const next = Math.min(Math.max(base + delta, from), Math.max(from, before - 1));
        setCursor(next);
        break;
      }
      case "Home":
        e.preventDefault();
        setKeyboardMode(true);
        setCursor(from);
        break;
      case "End":
        e.preventDefault();
        setKeyboardMode(true);
        setCursor(Math.max(from, before - BIN_SECONDS));
        break;
      case "Enter":
      case " ": {
        e.preventDefault();
        setKeyboardMode(true);
        const at = cursor ?? hover?.time ?? from;
        const near = nearestEventAt(events, at, BIN_SECONDS);
        if (near) onJumpToEvent(near);
        else onSelectionChange(binWindow(at, from, before));
        break;
      }
      case "Escape":
        if (selection) {
          e.preventDefault();
          onSelectionChange(undefined);
        }
        break;
      default:
        break;
    }
  };

  // The band shown for a saved selection or a drag in progress.
  const band = useMemo(() => {
    if (drag?.moved) {
      const start = Math.min(drag.anchor, drag.current);
      const end = Math.max(drag.anchor, drag.current);
      return { start, end, draft: true };
    }
    if (selection) return { start: selection.start, end: selection.end, draft: false };
    return undefined;
  }, [drag, selection]);

  const hoveredBin = hover?.kind === "bin" ? hover.binIndex : drag ? Math.min(slots.length - 1, Math.max(0, Math.floor((drag.current - from) / BIN_SECONDS))) : -1;

  const guideFrac =
    drag?.moved
      ? fractionOf(drag.current, from, before)
      : drag
        ? undefined
        : hover
          ? hover.frac
          : focused && keyboardMode && cursor !== undefined
            ? fractionOf(cursor, from, before)
            : undefined;

  const tooltipFrac = drag?.moved
    ? fractionOf(drag.current, from, before)
    : hover
      ? hover.frac
      : focused && keyboardMode && cursor !== undefined
        ? fractionOf(cursor, from, before)
        : undefined;

  let tooltip: ReactNode = null;
  if (drag?.moved) {
    const start = Math.min(drag.anchor, drag.current);
    const end = Math.max(drag.anchor, drag.current);
    tooltip = (
      <>
        <strong>
          {hourMinute(start)} – {hourMinute(end)}
        </strong>
        <div style={{ opacity: 0.75 }}>{formatDuration(end - start)} selected · release to filter</div>
      </>
    );
  } else if (drag) {
    tooltip = (
      <>
        <strong>{hourMinute(drag.current)}</strong>
        <div style={{ opacity: 0.75 }}>Drag to select a time range</div>
      </>
    );
  } else if (hover?.kind === "marker") {
    const ev = hover.marker.event;
    tooltip = (
      <>
        <div>
          <strong>
            {ev.label}
            {ev.sub_label ? ` · ${ev.sub_label}` : ""}
          </strong>{" "}
          · {ev.camera}
        </div>
        <div>
          {hourMinute(ev.start_time)} – {ev.end_time ? hourMinute(ev.end_time) : "ongoing"} ·{" "}
          {ev.end_time ? formatDuration(ev.end_time - ev.start_time) : "ongoing"}
        </div>
        <div style={{ opacity: 0.7 }}>Click to jump to the event</div>
      </>
    );
  } else if (hover?.kind === "bin") {
    const slot = slots[hover.binIndex];
    const binEvents = eventsByBin[hover.binIndex] ?? [];
    tooltip = (
      <>
        <strong>
          {hourMinute(slot.at)} – {hourMinute(slot.at + BIN_SECONDS)}
        </strong>
        <div>{slot.cameras.length > 0 ? `motion on ${slot.cameras.join(", ")}` : "no motion"}</div>
        <div style={{ opacity: 0.7 }}>
          {binEvents.length > 0 ? `${count(binEvents.length, "event")} starting in this bin` : "no events start in this bin"}
        </div>
      </>
    );
  } else if (focused && keyboardMode && cursor !== undefined) {
    const near = nearestEventAt(events, cursor, BIN_SECONDS);
    tooltip = (
      <>
        <strong>{hourMinute(cursor)}</strong>
        <div style={{ opacity: 0.75 }}>
          {near ? `Enter jumps to ${near.label} on ${near.camera}` : `Enter selects ${hourMinute(cursor)} – ${hourMinute(cursor + BIN_SECONDS)}`}
        </div>
      </>
    );
  }

  // Hour ticks are drawn for the whole day; labels thin out so they never
  // collide: every 2 hours on wide screens, down to every 6 hours on phones.
  const labelStep = screens.xl ? 2 : screens.lg ? 3 : screens.md ? 4 : 6;
  const labelledTicks = ticks.filter((t) => t.hour % labelStep === 0);

  return (
    <div className="review-timeline">
      <div style={{ position: "relative" }}>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label="Motion and events timeline. Drag or use arrow keys to select a time range; Enter jumps to a nearby event."
          aria-valuemin={0}
          aria-valuemax={Math.round(before - from)}
          aria-valuenow={cursor !== undefined ? Math.round(cursor - from) : focused ? 0 : undefined}
          aria-valuetext={cursor !== undefined ? hourMinute(cursor) : focused ? hourMinute(from) : undefined}
          className="review-track"
          style={{
            position: "relative",
            height: TRACK_HEIGHT,
            overflow: "hidden",
            background: token.colorFillQuaternary,
            borderRadius: token.borderRadiusLG,
            border: `1px solid ${token.colorBorderSecondary}`,
            cursor: drag ? "grabbing" : hover?.kind === "marker" ? "pointer" : "crosshair",
            touchAction: "none",
            userSelect: "none",
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          onPointerLeave={() => {
            if (!dragRef.current) setHover(undefined);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
        >
          {/* Hour grid lines and tick marks */}
          {ticks.map((tick) => {
            const left = fractionOf(tick.time, from, before) * 100;
            const labelled = tick.hour % labelStep === 0;
            return (
              <div key={tick.time} aria-hidden style={{ pointerEvents: "none" }}>
                <div
                  style={{
                    position: "absolute",
                    left: `${left}%`,
                    top: 0,
                    bottom: 0,
                    width: 1,
                    background: token.colorBorderSecondary,
                    opacity: 0.5,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    left: `${left}%`,
                    top: labelled ? TRACK_HEIGHT - 13 : TRACK_HEIGHT - 8,
                    height: labelled ? 13 : 8,
                    width: 1,
                    background: labelled ? token.colorTextTertiary : token.colorBorder,
                  }}
                />
              </div>
            );
          })}

          {/* Motion bars */}
          <div
            aria-hidden
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: BAR_TOP,
              height: BAR_HEIGHT,
              display: "flex",
              alignItems: "flex-end",
              pointerEvents: "none",
              zIndex: 1,
            }}
          >
            {slots.map((s, i) => (
              <div key={i} style={{ flex: "1 1 0", minWidth: 0, height: "100%", display: "flex", alignItems: "flex-end" }}>
                <div
                  className="review-bar"
                  style={{
                    width: "100%",
                    height: s.motion > 0 ? `${Math.max(s.motion, 3)}%` : 2,
                    background: s.motion > 0 ? token.colorPrimary : token.colorBorderSecondary,
                    opacity: hoveredBin === i ? 1 : 0.88,
                    borderRadius: 1,
                  }}
                />
              </div>
            ))}
          </div>

          {/* Saved selection or drag band */}
          {band && band.end > band.start && (
            <div
              aria-hidden
              className="review-selection"
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${fractionOf(band.start, from, before) * 100}%`,
                width: `${(fractionOf(band.end, from, before) - fractionOf(band.start, from, before)) * 100}%`,
                background: token.colorPrimaryBg,
                borderLeft: `2px ${band.draft ? "dashed" : "solid"} ${token.colorPrimary}`,
                borderRight: `2px ${band.draft ? "dashed" : "solid"} ${token.colorPrimary}`,
                pointerEvents: "none",
                zIndex: 3,
              }}
            >
              <div
                style={{
                  position: "absolute",
                  top: 3,
                  left: 3,
                  width: 4,
                  height: 18,
                  borderRadius: 2,
                  background: token.colorPrimary,
                }}
              />
              <div
                style={{
                  position: "absolute",
                  top: 3,
                  right: 3,
                  width: 4,
                  height: 18,
                  borderRadius: 2,
                  background: token.colorPrimary,
                }}
              />
            </div>
          )}

          {/* Event markers in two lanes */}
          <div
            aria-hidden
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: MARKER_TOP,
              height: MARKER_LANES * MARKER_HEIGHT + (MARKER_LANES - 1) * MARKER_GAP,
              pointerEvents: "none",
              zIndex: 5,
            }}
          >
            {markers.map((m) => {
              const ev = m.event;
              const active = ev.id === activeEventId || (hover?.kind === "marker" && hover.marker.event.id === ev.id);
              const dimmed = !!selection && !overlapsSelection(ev, selection);
              const color = labelColor(ev.label, token.colorPrimary);
              const left = m.startFrac * 100;
              const width = Math.max(0.4, (m.endFrac - m.startFrac) * 100);
              return (
                <div
                  key={ev.id}
                  className="review-marker"
                  data-active={active ? "true" : "false"}
                  data-label={ev.label}
                  style={{
                    position: "absolute",
                    top: m.lane * (MARKER_HEIGHT + MARKER_GAP),
                    left: `min(${left}%, calc(100% - 6px))`,
                    width: `max(6px, ${width}%)`,
                    height: MARKER_HEIGHT,
                    background: color,
                    opacity: dimmed ? 0.3 : 1,
                    borderRadius: 3,
                    boxShadow: active ? `0 0 0 2px ${token.colorBgContainer}, 0 0 0 3px ${color}` : undefined,
                  }}
                />
              );
            })}
          </div>

          {/* Crosshair */}
          {guideFrac !== undefined && (
            <div
              aria-hidden
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${guideFrac * 100}%`,
                width: 1,
                background: token.colorTextSecondary,
                borderLeft: `1px dashed ${token.colorTextSecondary}`,
                pointerEvents: "none",
                zIndex: 6,
              }}
            />
          )}
        </div>

        {/* Hover, drag and keyboard tooltip */}
        {tooltip && tooltipFrac !== undefined && (
          <div
            role="tooltip"
            className="review-tooltip"
            style={{
              position: "absolute",
              top: BAR_TOP,
              left: `${Math.min(90, Math.max(10, tooltipFrac * 100))}%`,
              transform: "translateX(-50%)",
              zIndex: 10,
              pointerEvents: "none",
              background: token.colorBgElevated,
              border: `1px solid ${token.colorBorderSecondary}`,
              borderRadius: token.borderRadius,
              boxShadow: token.boxShadowSecondary,
              padding: "6px 8px",
              fontSize: 12,
              lineHeight: 1.45,
              color: token.colorText,
              whiteSpace: "nowrap",
              maxWidth: "90%",
            }}
          >
            {tooltip}
          </div>
        )}
      </div>

      {/* Hour labels */}
      <div style={{ position: "relative", height: 18, marginTop: 4 }} aria-hidden>
        {labelledTicks.map((tick) => {
          const frac = fractionOf(tick.time, from, before);
          const left = frac * 100;
          return (
            <span
              key={tick.time}
              style={{
                position: "absolute",
                left: `${left}%`,
                transform: tick.hour === 0 ? "none" : frac > 0.9 ? "translateX(-100%)" : "translateX(-50%)",
                fontSize: 11,
                color: token.colorTextTertiary,
                whiteSpace: "nowrap",
              }}
            >
              {tick.label}
            </span>
          );
        })}
      </div>

      {/* Legend and hint */}
      <Space size={12} wrap style={{ marginTop: 8, width: "100%", justifyContent: "space-between" }}>
        <Space size={12} wrap>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: token.colorTextSecondary }}>
            <span aria-hidden style={{ width: 10, height: 10, borderRadius: 2, background: token.colorPrimary, display: "inline-block" }} />
            Motion
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: token.colorTextSecondary }}>
            <span aria-hidden style={{ width: 14, height: 6, borderRadius: 2, background: token.colorWarning, display: "inline-block" }} />
            Events
          </span>
        </Space>
        <Typography.Text type="secondary" className="review-timeline-hint" style={{ fontSize: 12 }}>
          {screens.sm ? "Drag to select a time range · click a marker to jump" : "Drag to select · tap a marker to jump"}
        </Typography.Text>
      </Space>
    </div>
  );
}
