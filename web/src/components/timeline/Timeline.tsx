// Timeline is the shared, seekable day timeline used by Review, Playback and
// Events. It draws recording coverage, motion bins and event spans across
// their full duration, supports zooming and panning with a full-day minimap,
// drags a playhead/handlebar or selects a range, and keeps a slider role with
// full keyboard control. Colours come from the Ant Design theme tokens.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { Button, Flex, Grid, Space, Tooltip, Typography, theme } from "antd";
import {
  CloseOutlined,
  CompressOutlined,
  LeftOutlined,
  RightOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@ant-design/icons";
import {
  DRAG_THRESHOLD_PX,
  MAX_ZOOM_INDEX,
  MIN_EVENT_WIDTH_PX,
  ZOOM_LEVELS,
  binRange,
  canPanEarlier,
  canPanLater,
  clamp,
  clampFraction,
  clockEndLabel,
  dayMotionSlots,
  durationLabel,
  eventColor,
  eventOverlapsRange,
  eventSpans,
  eventZones,
  fractionOf,
  motionSlotAtTime,
  nearestEventStart,
  normalizeRange,
  rangeLabelText,
  recordingAtTime,
  recordingSpans,
  recordingStop,
  shortTimeLabel,
  spanAtTime,
  timeAtPosition,
  timeLabel,
  timelineTicks,
  visibleMotionSlots,
  zoomAnchor,
  type MotionBinLike,
  type MotionSlot,
  type RecordingLike,
  type RecordingSpan,
  type TimeRange,
  type TimelineEvent,
  type TimelineSpan,
  type TimelineTick,
  type VisibleMotionSlot,
} from "../../lib/timeline";
import type { TimeConfig } from "../../lib/review";
import { useTimelineZoom } from "./useTimelineZoom";
import TimelineOverview from "./TimelineOverview";
import "./timeline.css";

export type TimelineVariant = "review" | "playback" | "events";

export type TimelineProps = {
  from: number;
  before: number;
  events: TimelineEvent[];
  motion?: MotionBinLike[];
  recordings?: RecordingLike[];
  selection?: TimeRange | null;
  cursor?: number | null;
  onCursorChange?: (time: number) => void;
  onSeek?: (time: number) => void;
  onSelectRange?: (range: TimeRange, meta?: { source: "drag" | "bin" }) => void;
  onClearSelection?: () => void;
  onEventActivate?: (event: TimelineEvent) => void;
  activeEventId?: string;
  variant?: TimelineVariant;
  ariaLabel?: string;
  compact?: boolean;
  loading?: boolean;
  emptyMessage?: string;
  showClearButton?: boolean;
  // Ruler tick label formatter for pages that show the configured clock and
  // timezone (Playback); without it ticks use the browser's 24 hour clock.
  tickLabel?: (time: number, minuteLabels: boolean, dayEnd: boolean) => string;
  // "visual" draws label names with a pseudo element, which keeps the legend
  // readable while leaving the DOM text free for pages whose lists already
  // show those labels.
  legendLabelMode?: "text" | "visual";
  motionScale?: number;
  className?: string;
  // Clock and timezone for every label, tooltip and aria string. Omitted
  // callers keep the original 24-hour browser time.
  timeConfig?: TimeConfig;
  // Changing this resets zoom, playhead and interaction state. Bounds that
  // slide while it stays the same (a rolling window refresh) keep them.
  resetKey?: string;
};

type Geometry = {
  height: number;
  ruler: number;
  recordingTop: number;
  recordingHeight: number;
  motionTop: number;
  motionHeight: number;
  motionTopRecorded: number;
  motionHeightRecorded: number;
  eventTop: number;
  eventHeight: number;
  eventGap: number;
  lanes: number;
  eventHitTop: number;
  eventHitBottom: number;
};

const FULL_GEO: Geometry = {
  height: 148,
  ruler: 22,
  recordingTop: 24,
  recordingHeight: 11,
  motionTop: 24,
  motionHeight: 54,
  motionTopRecorded: 42,
  motionHeightRecorded: 36,
  eventTop: 88,
  eventHeight: 14,
  eventGap: 3,
  lanes: 2,
  eventHitTop: 84,
  eventHitBottom: 124,
};

const COMPACT_GEO: Geometry = {
  height: 116,
  ruler: 20,
  recordingTop: 20,
  recordingHeight: 8,
  motionTop: 20,
  motionHeight: 34,
  motionTopRecorded: 32,
  motionHeightRecorded: 22,
  eventTop: 62,
  eventHeight: 12,
  eventGap: 3,
  lanes: 2,
  eventHitTop: 58,
  eventHitBottom: 94,
};

type HoverState =
  | { kind: "event"; event: TimelineEvent; time: number }
  | { kind: "point"; time: number };

type DragState = {
  mode: "range" | "scrub";
  anchor: number;
  current: number;
  startX: number;
  moved: boolean;
  candidate?: TimelineSpan;
  anchorCursor?: number;
  timeOffset?: number;
  pointerId?: number;
};

function clampTransform(frac: number): string {
  if (frac < 0.08) return "none";
  if (frac > 0.92) return "translateX(-100%)";
  return "translateX(-50%)";
}

function viewEndLabel(time: number, dayBefore: number, config?: TimeConfig): string {
  return Math.abs(time - dayBefore) < 0.5 ? clockEndLabel(time, config) : shortTimeLabel(time, config);
}

// --- Memoised drawing layers -------------------------------------------------

type GridProps = {
  ticks: TimelineTick[];
  geo: Geometry;
  border: string;
  borderStrong: string;
};

const GridLayer = memo(function GridLayer({ ticks, geo, border, borderStrong }: GridProps) {
  return (
    <div aria-hidden className="timeline-grid" style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 0 }}>
      {ticks.map((tick) => (
        <div key={tick.time}>
          <div
            style={{
              position: "absolute",
              left: `${tick.frac * 100}%`,
              top: 0,
              bottom: 0,
              width: 1,
              background: tick.major ? borderStrong : border,
              opacity: tick.major ? 0.75 : 0.45,
            }}
          />
          <div
            style={{
              position: "absolute",
              left: `${tick.frac * 100}%`,
              bottom: 0,
              width: 1,
              height: tick.major ? 12 : 6,
              background: tick.major ? borderStrong : border,
            }}
          />
        </div>
      ))}
      <span style={{ display: "none" }}>{geo.height}</span>
    </div>
  );
});

type TickLabelsProps = { ticks: TimelineTick[]; color: string; clockFormatted?: boolean };
const TickLabels = memo(function TickLabels({ ticks, color, clockFormatted = false }: TickLabelsProps) {
  return (
    <div style={{ position: "relative", height: 18, marginTop: 4 }} aria-hidden>
      {ticks
        .filter((tick) => tick.major && tick.label)
        .map((tick) => (
          <span
            key={tick.time}
            className="timeline-tick-label"
            data-clock-formatted={clockFormatted ? "true" : undefined}
            style={{
              position: "absolute",
              left: `${tick.frac * 100}%`,
              transform: tick.frac <= 0.001 ? "none" : tick.frac >= 0.999 ? "translateX(-100%)" : "translateX(-50%)",
              fontSize: 11,
              color,
              whiteSpace: "nowrap",
            }}
          >
            {tick.label}
          </span>
        ))}
    </div>
  );
});

type MotionProps = {
  slots: VisibleMotionSlot[];
  geo: Geometry;
  recorded: boolean;
  color: string;
  idleColor: string;
  hoveredIndex?: number;
};

const MotionLayer = memo(function MotionLayer({ slots, geo, recorded, color, idleColor, hoveredIndex }: MotionProps) {
  const top = recorded ? geo.motionTopRecorded : geo.motionTop;
  const height = recorded ? geo.motionHeightRecorded : geo.motionHeight;
  return (
    <div
      aria-hidden
      className="timeline-motion"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top,
        height,
        pointerEvents: "none",
        zIndex: 1,
      }}
    >
      {slots.map((slot) => {
        const width = Math.max((slot.endFrac - slot.startFrac) * 100, 0.05);
        const active = slot.motion > 0;
        return (
          <div
            key={slot.index}
            className="review-bar timeline-bar"
            data-motion={active ? "true" : "false"}
            style={{
              position: "absolute",
              left: `${slot.startFrac * 100}%`,
              width: `${width}%`,
              bottom: 0,
              height: active ? `${Math.max(slot.motion, 3)}%` : 2,
              background: active ? color : idleColor,
              opacity: hoveredIndex === slot.index ? 1 : 0.88,
              borderRadius: 1,
            }}
          />
        );
      })}
    </div>
  );
});

type RecordingsProps = { spans: RecordingSpan[]; geo: Geometry; color: string };
const RecordingLayer = memo(function RecordingLayer({ spans, geo, color }: RecordingsProps) {
  return (
    <div
      aria-hidden
      className="timeline-recordings"
      style={{ position: "absolute", left: 0, right: 0, top: geo.recordingTop, height: geo.recordingHeight, pointerEvents: "none", zIndex: 1 }}
    >
      {spans.map((span) => (
        <div
          key={span.recording.id}
          className="timeline-recording"
          data-motion={(span.recording.motion ?? 0) > 0 ? "true" : "false"}
          style={{
            position: "absolute",
            left: `${span.startFrac * 100}%`,
            width: `${Math.max((span.endFrac - span.startFrac) * 100, 0.25)}%`,
            top: 0,
            height: "100%",
            background: color,
            opacity: 0.82,
            borderRadius: 3,
            overflow: "hidden",
          }}
        >
          {(span.recording.motion ?? 0) > 0 && (
            <span style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 3, background: "currentColor", opacity: 0.9 }} />
          )}
        </div>
      ))}
    </div>
  );
});

type EventsProps = {
  spans: TimelineSpan[];
  geo: Geometry;
  activeEventId?: string;
  selection?: TimeRange | null;
  fallbackColor: string;
  ringColor: string;
  timeConfig?: TimeConfig;
  onActivate: (event: TimelineEvent) => void;
};

const EventLayer = memo(function EventLayer({
  spans,
  geo,
  activeEventId,
  selection,
  fallbackColor,
  ringColor,
  timeConfig,
  onActivate,
}: EventsProps) {
  const hasSelection = !!selection && selection.end > selection.start;
  return (
    <div
      className="timeline-events"
      style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 4 }}
    >
      {spans.map((span, index) => {
        const event = span.event;
        const color = eventColor(event.label, fallbackColor);
        const active = activeEventId != null && event.id === activeEventId;
        const overlaps = hasSelection && eventOverlapsRange(event, selection!);
        const dimmed = hasSelection && !overlaps;
        const left = span.startFrac * 100;
        const width = Math.max((span.endFrac - span.startFrac) * 100, 0);
        return (
          <button
            key={event.id ?? `${event.start_time}-${event.label}-${index}`}
            type="button"
            tabIndex={-1}
            className={`timeline-event review-marker${span.ongoing ? " timeline-event--ongoing" : ""}`}
            data-label={event.label}
            data-active={active ? "true" : "false"}
            data-ongoing={span.ongoing ? "true" : "false"}
            data-selected={overlaps ? "true" : "false"}
            aria-label={`Event ${event.label} at ${timeLabel(event.start_time, timeConfig)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onActivate(event);
            }}
            style={{
              position: "absolute",
              top: geo.eventTop + span.lane * (geo.eventHeight + geo.eventGap),
              left: `${left}%`,
              width: `${width}%`,
              minWidth: MIN_EVENT_WIDTH_PX,
              height: geo.eventHeight,
              padding: 0,
              border: 0,
              borderRadius: 4,
              background: color,
              backgroundImage: span.ongoing
                ? "repeating-linear-gradient(135deg, rgba(255,255,255,.42) 0 3px, transparent 3px 7px)"
                : undefined,
              opacity: dimmed ? 0.28 : 1,
              cursor: "pointer",
              pointerEvents: "auto",
              zIndex: active ? 3 : 1,
              boxShadow: active
                ? `0 0 0 2px ${ringColor}, 0 0 0 4px ${color}`
                : overlaps
                  ? `0 0 0 1.5px ${ringColor}`
                  : undefined,
            }}
          />
        );
      })}
    </div>
  );
});

// --- Tooltip content helpers ------------------------------------------------

function eventTooltip(
  event: TimelineEvent,
  variant: TimelineVariant,
  keyboard = false,
  timeConfig?: TimeConfig,
): ReactNode {
  const zones = eventZones(event);
  const score = event.top_score ?? event.score;
  const hint = keyboard
    ? variant === "playback"
      ? "Enter to seek to this event"
      : "Enter to open this event"
    : variant === "playback"
      ? "Click to play this event"
      : "Click to jump to the event";
  const title = `${event.label}${event.sub_label ? ` · ${event.sub_label}` : ""}${event.camera ? ` · ${event.camera}` : ""}`;
  const when = `${shortTimeLabel(event.start_time, timeConfig)} – ${
    event.end_time != null ? shortTimeLabel(event.end_time, timeConfig) : "ongoing"
  } · ${event.end_time != null ? durationLabel(event.end_time - event.start_time) : "ongoing"}`;
  return (
    <>
      <strong>{title}</strong>
      <div>{when}</div>
      {score != null && Number.isFinite(score) && <div>{`score ${Math.round(score * 100)}%`}</div>}
      {zones.length > 0 && <div>{`zones ${zones.join(", ")}`}</div>}
      <div style={{ opacity: 0.7 }}>{hint}</div>
    </>
  );
}

function LegendItem({
  color,
  label,
  patterned = false,
  visualLabel = false,
}: {
  color: string;
  label: string;
  patterned?: boolean;
  visualLabel?: boolean;
}) {
  return (
    <span
      className="timeline-legend-item"
      title={label}
      style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: "inherit", whiteSpace: "nowrap" }}
    >
      <span
        aria-hidden
        style={{
          width: 10,
          height: 10,
          borderRadius: 3,
          background: color,
          backgroundImage: patterned
            ? "repeating-linear-gradient(135deg, rgba(255,255,255,.45) 0 2px, transparent 2px 5px)"
            : undefined,
          display: "inline-block",
          flex: "none",
        }}
      />
      {visualLabel ? (
        <span className="timeline-legend-visual" data-legend-label={label} aria-hidden />
      ) : (
        <span>{label}</span>
      )}
    </span>
  );
}

// --- The shared timeline -----------------------------------------------------

export default function Timeline({
  from,
  before,
  events,
  motion,
  recordings,
  selection,
  cursor,
  onCursorChange,
  onSeek,
  onSelectRange,
  onClearSelection,
  onEventActivate,
  activeEventId,
  variant = "review",
  ariaLabel,
  compact = false,
  loading = false,
  emptyMessage,
  showClearButton = variant !== "review",
  legendLabelMode = "text",
  motionScale = 300,
  className,
  timeConfig,
  resetKey,
  tickLabel,
}: TimelineProps) {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const geo = compact ? COMPACT_GEO : FULL_GEO;
  const dayFrom = from;
  const dayBefore = before;
  const trackRef = useRef<HTMLDivElement>(null);
  const [now] = useState(() => Date.now() / 1000);

  const {
    zoomIndex,
    view,
    canZoomIn,
    canZoomOut,
    zoomIn,
    zoomOut,
    zoomToLevel,
    resetZoom,
    panBy,
    panToCenter,
    anchorForZoom,
  } = useTimelineZoom(dayFrom, dayBefore, resetKey);

  // Cursor can be controlled by the page (Playback follows its player) or
  // left uncontrolled (Events keeps its own).
  const cursorControlled = cursor !== undefined;
  const [innerCursor, setInnerCursor] = useState<number | null>(null);
  const rawCursor = cursorControlled ? cursor : innerCursor;
  const [scrub, setScrub] = useState<number | null>(null);
  const effectiveCursor = scrub ?? rawCursor;

  const [hover, setHover] = useState<HoverState | null>(null);
  const [drag, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [focused, setFocused] = useState(false);
  const [keyboardMode, setKeyboardMode] = useState(false);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ distance: number; active: boolean } | null>(null);

  const setDrag = useCallback((next: DragState | null) => {
    dragRef.current = next;
    setDragState(next);
  }, []);

  const setCursorTime = useCallback(
    (time: number) => {
      if (!cursorControlled) setInnerCursor(time);
      onCursorChange?.(time);
    },
    [cursorControlled, onCursorChange],
  );

  // Only a real range change (a new resetKey or a new day when none is given)
  // clears zoom, drag, hover and keyboard state. Bounds that slide on a
  // rolling refresh keep every bit of interaction state.
  const resetSignal = resetKey ?? `${dayFrom}|${dayBefore}`;
  const prevResetRef = useRef(resetSignal);
  useEffect(() => {
    if (prevResetRef.current === resetSignal) return;
    prevResetRef.current = resetSignal;
    dragRef.current = null;
    setDragState(null);
    setScrub(null);
    setHover(null);
    setFocused(false);
    setKeyboardMode(false);
    if (!cursorControlled) setInnerCursor(null);
  }, [resetSignal, cursorControlled]);

  // An uncontrolled cursor is clamped into the new bounds when they slide.
  const boundsRef = useRef(`${dayFrom}|${dayBefore}`);
  useEffect(() => {
    const bounds = `${dayFrom}|${dayBefore}`;
    if (boundsRef.current === bounds) return;
    boundsRef.current = bounds;
    if (cursorControlled) return;
    setInnerCursor((current) =>
      current == null ? current : clamp(current, dayFrom, dayBefore),
    );
  }, [dayFrom, dayBefore, cursorControlled]);

  const recorded = recordings !== undefined;
  const motionColor = recorded ? token.colorWarning : token.colorPrimary;

  const daySlots: MotionSlot[] | undefined = useMemo(
    () => (motion !== undefined ? dayMotionSlots(motion, dayFrom, dayBefore, motionScale) : undefined),
    [motion, dayFrom, dayBefore, motionScale],
  );
  const visibleSlots = useMemo(
    () => (daySlots ? visibleMotionSlots(daySlots, view.from, view.before) : []),
    [daySlots, view.from, view.before],
  );
  const spans = useMemo(
    () => eventSpans(events, view.from, view.before, geo.lanes, now),
    [events, view.from, view.before, geo.lanes, now],
  );
  const recSpans = useMemo(
    () => (recordings !== undefined ? recordingSpans(recordings, view.from, view.before) : []),
    [recordings, view.from, view.before],
  );

  const density = screens.xl ? 2 : screens.lg ? 3 : screens.md ? 4 : 6;
  const ticks = useMemo(
    () => timelineTicks(view.from, view.before, { dayFrom, dayBefore, density, timeConfig, label: tickLabel }),
    [view.from, view.before, dayFrom, dayBefore, density, timeConfig, tickLabel],
  );

  const legendLabels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.label, (counts.get(event.label) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(([label]) => label);
  }, [events]);

  const activateEvent = useCallback(
    (event: TimelineEvent) => {
      if (onEventActivate) onEventActivate(event);
      else onSeek?.(event.start_time);
    },
    [onEventActivate, onSeek],
  );

  const pointerTime = useCallback(
    (clientX: number, rect: DOMRect): number =>
      timeAtPosition(clientX, rect.left, rect.width, view.from, view.before, true),
    [view.from, view.before],
  );

  const eventTolerance = useCallback(
    (rect: DOMRect): number => (MIN_EVENT_WIDTH_PX / Math.max(rect.width, 1)) * view.span,
    [view.span],
  );

  const updateHoverAt = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      if (rect.width <= 0) return;
      const time = pointerTime(clientX, rect);
      const y = clientY - rect.top;
      if (y >= geo.eventHitTop && y <= geo.eventHitBottom) {
        const span = spanAtTime(spans, time, eventTolerance(rect));
        if (span) {
          setHover({ kind: "event", event: span.event, time });
          return;
        }
      }
      setHover({ kind: "point", time });
    },
    [pointerTime, geo.eventHitTop, geo.eventHitBottom, spans, eventTolerance],
  );

  const erasePointer = useCallback((pointerId?: number) => {
    if (pointerId === undefined) return;
    pointersRef.current.delete(pointerId);
    if (pointersRef.current.size === 0) {
      pinchRef.current = null;
    }
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = trackRef.current;
    if (!el) return;

    if (e.pointerType === "touch") {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointersRef.current.size === 2) {
        const pts = [...pointersRef.current.values()];
        pinchRef.current = {
          distance: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
          active: true,
        };
        dragRef.current = null;
        setDragState(null);
        setScrub(null);
        try {
          el.setPointerCapture?.(e.pointerId);
        } catch {
          /* pointer capture is optional */
        }
        return;
      }
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    setKeyboardMode(false);
    const time = pointerTime(e.clientX, rect);
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      /* pointer capture is optional in jsdom and older browsers */
    }

    // The handlebar knob and its time pill are a scrub control: dragging
    // them moves the playhead and seeks when released.
    if (
      effectiveCursor != null &&
      effectiveCursor >= view.from &&
      effectiveCursor <= view.before &&
      y <= geo.ruler + 2 &&
      Math.abs(x - fractionOf(effectiveCursor, view.from, view.before) * rect.width) <= 36
    ) {
      setDrag({
        mode: "scrub",
        anchor: effectiveCursor,
        current: effectiveCursor,
        startX: e.clientX,
        moved: false,
        anchorCursor: effectiveCursor,
        timeOffset: effectiveCursor - time,
        pointerId: e.pointerId,
      });
      setHover(null);
      return;
    }

    let candidate: TimelineSpan | undefined;
    if (y >= geo.eventHitTop && y <= geo.eventHitBottom) {
      candidate = spanAtTime(spans, time, eventTolerance(rect));
    }
    setDrag({
      mode: "range",
      anchor: time,
      current: time,
      startX: e.clientX,
      moved: false,
      candidate,
      pointerId: e.pointerId,
    });
    updateHoverAt(e.clientX, e.clientY, rect);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el) return;

    if (e.pointerType === "touch" && pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointersRef.current.size >= 2 && pinchRef.current) {
        const pts = [...pointersRef.current.values()];
        const distance = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const rect = el.getBoundingClientRect();
        const midTime =
          rect.width > 0 ? timeAtPosition(midX, rect.left, rect.width, view.from, view.before, true) : view.center;
        if (distance > pinchRef.current.distance * 1.25) {
          if (zoomIndex < MAX_ZOOM_INDEX) zoomToLevel(zoomIndex + 1, midTime);
          pinchRef.current.distance = distance;
        } else if (distance < pinchRef.current.distance * 0.8) {
          if (zoomIndex > 0) zoomToLevel(zoomIndex - 1, anchorForZoom(effectiveCursor));
          pinchRef.current.distance = distance;
        }
        return;
      }
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const d = dragRef.current;
    if (!d) {
      setKeyboardMode(false);
      updateHoverAt(e.clientX, e.clientY, rect);
      return;
    }
    const time = pointerTime(e.clientX, rect);
    if (d.mode === "scrub") {
      const moved = d.moved || Math.abs(e.clientX - d.startX) >= DRAG_THRESHOLD_PX;
      const nextTime = clamp(Math.round(time + (d.timeOffset ?? 0)), dayFrom, dayBefore);
      setDrag({ ...d, current: nextTime, moved });
      if (moved) {
        setScrub(nextTime);
        setCursorTime(nextTime);
      }
      return;
    }
    const moved = d.moved || Math.abs(e.clientX - d.startX) >= DRAG_THRESHOLD_PX;
    setDrag({ ...d, current: time, moved });
  };

  const finishPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const el = trackRef.current;
    const wasPinch = e.pointerType === "touch" && pointersRef.current.size >= 2;
    if (e.pointerType === "touch") erasePointer(e.pointerId);
    const d = dragRef.current;
    dragRef.current = null;
    setDragState(null);
    setHover(null);
    if (el) {
      try {
        el.releasePointerCapture?.(e.pointerId);
      } catch {
        /* pointer capture is optional */
      }
    }
    if (wasPinch || !d || !el || cancelled) {
      setScrub(null);
      return;
    }
    const rect = el.getBoundingClientRect();

    if (d.mode === "scrub") {
      const final = d.moved ? d.current : (d.anchorCursor ?? d.anchor);
      setScrub(null);
      setCursorTime(final);
      onSeek?.(final);
      return;
    }

    if (d.moved) {
      const endTime = rect.width > 0 ? pointerTime(e.clientX, rect) : d.anchor;
      const minSpan = variant === "playback" ? 0 : 60;
      const range = normalizeRange(d.anchor, endTime, dayFrom, dayBefore, minSpan);
      if (range.end > range.start) {
        onSelectRange?.(range, { source: "drag" });
        setCursorTime(range.start);
      }
      return;
    }

    if (d.candidate) {
      activateEvent(d.candidate.event);
      return;
    }

    const time = d.anchor;
    if (variant === "playback") {
      onSeek?.(time);
      return;
    }
    const range = binRange(time, dayFrom, dayBefore, motionScale);
    setCursorTime(time);
    onSelectRange?.(range, { source: "bin" });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const current = effectiveCursor;
    const isPlayback = variant === "playback";
    const back = e.key === "ArrowLeft" || e.key === "PageUp";
    const eps = 0.5;
    const currentInView =
      current != null && current >= view.from - eps && current <= view.before + eps;
    const hoverInView =
      !isPlayback &&
      hover?.kind === "point" &&
      hover.time >= view.from - eps &&
      hover.time <= view.before + eps;
    const hoverTime = !isPlayback && hover?.kind === "point" && hoverInView ? hover.time : undefined;
    // Keyboard navigation always starts inside the visible window: an
    // off-screen cursor or a fresh zoomed view never jumps back to the day
    // edges, and moving past the window pans it so the cursor stays visible.
    const base = currentInView ? current! : (hoverTime ?? (back ? view.before : view.from));
    let next: number | undefined;
    let handled = true;

    switch (e.key) {
      case "ArrowLeft":
      case "ArrowRight": {
        const step = isPlayback ? (e.shiftKey ? 300 : 60) : e.shiftKey ? 3600 : 300;
        const delta = e.key === "ArrowLeft" ? -step : step;
        const limit = isPlayback ? dayBefore : Math.max(dayFrom, dayBefore - 1);
        next = clamp(base + delta, dayFrom, limit);
        break;
      }
      case "PageUp":
        next = clamp(base - 3600, dayFrom, isPlayback ? dayBefore : Math.max(dayFrom, dayBefore - 1));
        break;
      case "PageDown":
        next = clamp(base + 3600, dayFrom, isPlayback ? dayBefore : Math.max(dayFrom, dayBefore - 1));
        break;
      case "Home":
        next = dayFrom;
        break;
      case "End":
        next = isPlayback ? dayBefore : Math.max(dayFrom, dayBefore - 300);
        break;
      case "Enter":
      case " ":
      case "Spacebar": {
        setKeyboardMode(true);
        const at = currentInView ? current! : base;
        if (isPlayback) {
          onSeek?.(at);
          break;
        }
        const near = nearestEventStart(events, at, motionScale);
        if (near) {
          activateEvent(near);
        } else {
          const range = binRange(at, dayFrom, dayBefore, motionScale);
          setCursorTime(at);
          onSelectRange?.(range, { source: "bin" });
        }
        break;
      }
      case "Escape":
        if (selection) {
          onClearSelection?.();
        } else {
          handled = false;
        }
        break;
      default:
        handled = false;
    }

    if (!handled) return;
    e.preventDefault();
    if (next !== undefined) {
      setKeyboardMode(true);
      setCursorTime(next);
      if (next < view.from - eps || next > view.before + eps) panToCenter(next);
    }
  };

  // Wheel: ctrl/command (or trackpad pinch) zooms around the pointer, a plain
  // wheel or horizontal scroll pans a zoomed window. The listener is native
  // and non-passive so panning does not scroll the page underneath.
  useEffect(() => {
    const el = trackRef.current;
    if (!el || typeof el.addEventListener !== "function") return;
    const onWheel = (event: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const inside = event.clientX > rect.left && event.clientX < rect.right;
      const pointerTimeWheel = inside
        ? view.from + clampFraction((event.clientX - rect.left) / rect.width) * view.span
        : zoomAnchor(view, effectiveCursor);
      if (event.ctrlKey || event.metaKey) {
        if (event.deltaY === 0) return;
        event.preventDefault();
        if (event.deltaY < 0) {
          if (zoomIndex < MAX_ZOOM_INDEX) zoomToLevel(zoomIndex + 1, pointerTimeWheel);
        } else if (zoomIndex > 0) {
          zoomToLevel(zoomIndex - 1, zoomAnchor(view, effectiveCursor));
        }
        return;
      }
      if (zoomIndex > 0) {
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (delta === 0) return;
        event.preventDefault();
        panBy(delta * (view.span / Math.max(rect.width, 1)));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomIndex, view, effectiveCursor, zoomToLevel, panBy]);

  // --- Derived render data ---------------------------------------------------

  const hasSelection = !!selection && selection.end > selection.start;
  const minSpan = variant === "playback" ? 0 : 60;
  const dragRange = drag && drag.mode === "range" && drag.moved
    ? normalizeRange(drag.anchor, drag.current, dayFrom, dayBefore, minSpan)
    : undefined;
  const band = dragRange && dragRange.end > dragRange.start
    ? { start: dragRange.start, end: dragRange.end, draft: true }
    : hasSelection
      ? { start: selection!.start, end: selection!.end, draft: false }
      : undefined;

  const shownCursor = effectiveCursor;
  const cursorInView = shownCursor != null && shownCursor >= view.from && shownCursor <= view.before;
  const cursorFrac = cursorInView ? fractionOf(shownCursor, view.from, view.before) : undefined;

  const guideTime =
    drag && drag.mode === "range" && drag.moved
      ? drag.current
      : drag
        ? undefined
        : hover
          ? hover.time
          : focused && keyboardMode && shownCursor != null
            ? shownCursor
            : undefined;
  const guideFrac = guideTime != null && guideTime >= view.from && guideTime <= view.before
    ? fractionOf(guideTime, view.from, view.before)
    : undefined;

  const hoveredSlotIndex = useMemo(() => {
    if (!daySlots) return undefined;
    if (hover?.kind === "point") return motionSlotAtTime(daySlots, hover.time, motionScale)?.index;
    if (drag?.moved) return motionSlotAtTime(daySlots, drag.current, motionScale)?.index;
    return undefined;
  }, [daySlots, hover, drag, motionScale]);

  // Hover, drag and keyboard tooltip.
  let tooltip: ReactNode = null;
  let tooltipTime: number | undefined;
  if (drag && drag.mode === "range" && drag.moved && variant !== "playback" && dragRange) {
    tooltipTime = drag.current;
    tooltip = (
      <>
        <strong>
          {shortTimeLabel(dragRange.start, timeConfig)} – {shortTimeLabel(dragRange.end, timeConfig)}
        </strong>
        <div style={{ opacity: 0.75 }}>{durationLabel(dragRange.end - dragRange.start)} selected · release to select</div>
      </>
    );
  } else if (!drag && hover?.kind === "event") {
    tooltipTime = hover.time;
    tooltip = eventTooltip(hover.event, variant, false, timeConfig);
  } else if (!drag && hover?.kind === "point") {
    tooltipTime = hover.time;
    const time = hover.time;
    if (variant === "playback") {
      const rec = recordingAtTime(recordings ?? [], time);
      const slot = daySlots ? motionSlotAtTime(daySlots, time, motionScale) : undefined;
      const text = rec
        ? `${timeLabel(time, timeConfig)} · Recording · ${durationLabel(recordingStop(rec) - rec.start_time)}${
            (rec.motion ?? 0) > 0 ? ` · motion ${rec.motion}` : ""
          }`
        : slot && slot.motion > 0
          ? `${timeLabel(time, timeConfig)} · Motion ${Math.round(slot.motion)}%`
          : `${timeLabel(time, timeConfig)} · No recording`;
      tooltip = text;
    } else {
      const slot = daySlots ? motionSlotAtTime(daySlots, time, motionScale) : undefined;
      const epochStart = Math.floor(time / motionScale) * motionScale;
      const binStart = slot?.at ?? Math.max(dayFrom, epochStart);
      const binEnd = slot?.end ?? Math.max(binStart, Math.min(before, epochStart + motionScale));
      const cameras = slot?.cameras ?? [];
      const binEvents = events.filter((ev) => ev.start_time >= binStart && ev.start_time < binEnd);
      tooltip = (
        <>
          <strong>
            {shortTimeLabel(binStart, timeConfig)} – {shortTimeLabel(binEnd, timeConfig)}
          </strong>
          <div>{cameras.length > 0 ? `motion on ${cameras.join(", ")}` : "no motion"}</div>
          <div style={{ opacity: 0.7 }}>
            {binEvents.length > 0
              ? `${binEvents.length} ${binEvents.length === 1 ? "event" : "events"} starting in this bin`
              : "no events start in this bin"}
          </div>
        </>
      );
    }
  } else if (!drag && focused && keyboardMode && shownCursor != null) {
    tooltipTime = shownCursor;
    const atSpan = spanAtTime(spans, shownCursor, 0);
    if (atSpan) {
      tooltip = eventTooltip(atSpan.event, variant, true, timeConfig);
    } else if (variant === "playback") {
      const nearRec = recordingAtTime(recordings ?? [], shownCursor);
      tooltip = (
        <>
          <strong>{timeLabel(shownCursor, timeConfig)}</strong>
          <div style={{ opacity: 0.8 }}>
            {nearRec ? `Recording · ${durationLabel(recordingStop(nearRec) - nearRec.start_time)}` : "No recording"} · Enter to seek
          </div>
        </>
      );
    } else {
      const near = nearestEventStart(events, shownCursor, motionScale);
      const range = binRange(shownCursor, dayFrom, dayBefore, motionScale);
      tooltip = (
        <>
          <strong>{shortTimeLabel(shownCursor, timeConfig)}</strong>
          <div style={{ opacity: 0.75 }}>
            {near
              ? `Enter jumps to ${near.label} on ${near.camera ?? "camera"}`
              : `Enter selects ${shortTimeLabel(range.start, timeConfig)} – ${shortTimeLabel(range.end, timeConfig)}`}
          </div>
        </>
      );
    }
  }

  const hasData =
    events.length > 0 ||
    (motion?.some((bin) => bin.motion > 0) ?? false) ||
    (recordings?.length ?? 0) > 0;
  const showEmpty = !loading && !!emptyMessage && !hasData;

  const rangeText = selection ? `${rangeLabelText(selection.start, selection.end, timeConfig)} · ${durationLabel(selection.end - selection.start)}` : "";
  const cursorText = shownCursor != null ? `Cursor ${timeLabel(shownCursor, timeConfig)}` : "";
  const defaultHint =
    variant === "playback"
      ? "Drag to select a range · click to seek"
      : variant === "events"
        ? "Drag to select a time window · click an event to open"
        : "Drag to select a time range · click a marker to jump";
  const showHeaderRow = true;

  const roleLabel =
    ariaLabel ??
    (variant === "playback"
      ? "Recording timeline"
      : variant === "events"
        ? "Events timeline"
        : "Motion and events timeline. Drag or use arrow keys to select a time range; Enter jumps to a nearby event.");

  const ariaMin = variant === "review" ? 0 : Math.round(dayFrom);
  const ariaMax = variant === "review" ? Math.round(dayBefore - dayFrom) : Math.round(dayBefore);
  let ariaNow: number | undefined;
  if (variant === "review") {
    ariaNow = shownCursor != null ? Math.round(shownCursor - dayFrom) : focused ? Math.round(view.from - dayFrom) : undefined;
  } else {
    ariaNow = shownCursor != null ? Math.round(shownCursor) : Math.round(view.from);
  }
  let ariaText: string | undefined;
  if (variant === "review") {
    ariaText = shownCursor != null ? shortTimeLabel(shownCursor, timeConfig) : focused ? shortTimeLabel(view.from, timeConfig) : undefined;
  } else if (variant === "playback") {
    ariaText =
      shownCursor != null
        ? `${timeLabel(shownCursor, timeConfig)}, ${recordingAtTime(recordings ?? [], shownCursor) ? "recorded" : "no recording"}`
        : "No time selected";
  } else {
    ariaText = shownCursor != null ? timeLabel(shownCursor, timeConfig) : "No time selected";
  }

  const canEarlier = canPanEarlier(view, dayFrom);
  const canLater = canPanLater(view, dayBefore);
  const tooltipFrac = tooltipTime != null ? fractionOf(tooltipTime, view.from, view.before) : undefined;
  const tooltipLeft = tooltipFrac != null ? clamp(tooltipFrac * 100, 10, 90) : 50;
  const timelineStyle = {
    "--timeline-accent": token.colorPrimary,
    "--review-accent": token.colorPrimary,
  } as CSSProperties;

  const zoomAnchorTime = anchorForZoom(shownCursor);
  const liveRange = drag && drag.mode === "range" && drag.moved && variant === "playback" ? dragRange : undefined;

  return (
    <Flex
      vertical
      gap={8}
      className={`timeline timeline--${variant}${compact ? " timeline--compact" : ""}${className ? ` ${className}` : ""}`}
      style={timelineStyle}
    >
      {/* Toolbar: zoom, pan and legend */}
      <Flex justify="space-between" align="center" wrap gap={8} className="timeline-toolbar">
        <Space size={4} wrap align="center">
          <Tooltip title="Zoom out">
            <Button
              size="small"
              type="text"
              icon={<ZoomOutOutlined />}
              aria-label="Zoom out"
              disabled={!canZoomOut}
              onClick={() => zoomOut(zoomAnchorTime)}
              style={{ minWidth: 26, paddingInline: 4 }}
            />
          </Tooltip>
          <Typography.Text
            strong
            className="timeline-zoom-level"
            aria-live="polite"
            style={{ fontSize: 12, color: token.colorTextSecondary }}
          >
            {ZOOM_LEVELS[zoomIndex].label}
          </Typography.Text>
          <Tooltip title="Zoom in">
            <Button
              size="small"
              type="text"
              icon={<ZoomInOutlined />}
              aria-label="Zoom in"
              disabled={!canZoomIn}
              onClick={() => zoomIn(zoomAnchorTime)}
              style={{ minWidth: 26, paddingInline: 4 }}
            />
          </Tooltip>
          <Tooltip title="Reset zoom to the whole day">
            <Button
              size="small"
              type="text"
              icon={<CompressOutlined />}
              aria-label="Reset zoom"
              disabled={zoomIndex === 0}
              onClick={resetZoom}
              style={{ minWidth: 26, paddingInline: 4 }}
            />
          </Tooltip>
          <Tooltip title="Pan earlier">
            <Button
              size="small"
              type="text"
              icon={<LeftOutlined />}
              aria-label="Pan earlier"
              disabled={!canEarlier}
              onClick={() => panBy(-view.span * 0.25)}
              style={{ minWidth: 26, paddingInline: 4 }}
            />
          </Tooltip>
          <Tooltip title="Pan later">
            <Button
              size="small"
              type="text"
              icon={<RightOutlined />}
              aria-label="Pan later"
              disabled={!canLater}
              onClick={() => panBy(view.span * 0.25)}
              style={{ minWidth: 26, paddingInline: 4 }}
            />
          </Tooltip>
          {zoomIndex > 0 && (
            <Typography.Text
              type="secondary"
              className="timeline-view-range"
              style={{ fontSize: 11, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
            >
              {viewEndLabel(view.from, dayBefore, timeConfig)} – {viewEndLabel(view.before, dayBefore, timeConfig)}
            </Typography.Text>
          )}
        </Space>
        <Space size={10} wrap align="center" className="timeline-legend" style={{ color: token.colorTextSecondary }}>
          {recordings !== undefined && <LegendItem color={token.colorPrimary} label="Recording" />}
          {motion !== undefined && <LegendItem color={motionColor} label="Motion" />}
          <LegendItem color={token.colorError} label="Event" patterned />
          {legendLabels.map((label) => (
            <LegendItem
              key={label}
              color={eventColor(label, token.colorPrimary)}
              label={label}
              visualLabel={legendLabelMode === "visual"}
            />
          ))}
        </Space>
      </Flex>

      {/* Status row: cursor, selection summary and clear control */}
      {showHeaderRow && (
        <Flex justify="space-between" align="center" wrap gap={8} className="timeline-status" style={{ minHeight: 24 }}>
          <Space size={12} wrap align="center">
            {shownCursor != null && (
              <Typography.Text type="secondary" style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                {cursorText}
              </Typography.Text>
            )}
            {selection && (
              <Typography.Text style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                {rangeText}
              </Typography.Text>
            )}
            {!selection && shownCursor == null && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {defaultHint}
              </Typography.Text>
            )}
          </Space>
          {selection && showClearButton && (
            <Button size="small" icon={<CloseOutlined />} onClick={onClearSelection}>
              Clear selection
            </Button>
          )}
        </Flex>
      )}

      <div className="timeline-stage" style={{ position: "relative" }}>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={roleLabel}
          aria-valuemin={ariaMin}
          aria-valuemax={ariaMax}
          aria-valuenow={ariaNow}
          aria-valuetext={ariaText}
          className="timeline-track review-track"
          style={{
            position: "relative",
            height: geo.height,
            overflow: "hidden",
            background: token.colorFillQuaternary,
            borderRadius: token.borderRadiusLG,
            border: `1px solid ${token.colorBorderSecondary}`,
            cursor: drag ? (drag.mode === "scrub" ? "ew-resize" : "grabbing") : "crosshair",
            touchAction: "none",
            userSelect: "none",
            WebkitUserSelect: "none",
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          onPointerLeave={() => {
            if (!dragRef.current) setHover(null);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
        >
          <GridLayer ticks={ticks} geo={geo} border={token.colorBorderSecondary} borderStrong={token.colorBorder} />

          {recordings !== undefined && (
            <RecordingLayer spans={recSpans} geo={geo} color={token.colorPrimary} />
          )}

          {motion !== undefined && (
            <MotionLayer
              slots={visibleSlots}
              geo={geo}
              recorded={recorded}
              color={motionColor}
              idleColor={token.colorBorderSecondary}
              hoveredIndex={hoveredSlotIndex}
            />
          )}

          <EventLayer
            spans={spans}
            geo={geo}
            activeEventId={activeEventId}
            selection={selection}
            fallbackColor={token.colorPrimary}
            ringColor={token.colorBgContainer}
            timeConfig={timeConfig}
            onActivate={activateEvent}
          />

          {/* Selection band (committed or live drag preview) */}
          {band && band.end > band.start && (
            <div
              aria-hidden
              data-testid="timeline-selection"
              className="timeline-selection review-selection"
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${fractionOf(band.start, view.from, view.before) * 100}%`,
                width: `${Math.max(
                  (fractionOf(band.end, view.from, view.before) - fractionOf(band.start, view.from, view.before)) * 100,
                  0,
                )}%`,
                background: token.colorPrimaryBg,
                borderLeft: `2px ${band.draft ? "dashed" : "solid"} ${token.colorPrimary}`,
                borderRight: `2px ${band.draft ? "dashed" : "solid"} ${token.colorPrimary}`,
                borderRadius: 2,
                pointerEvents: "none",
                zIndex: 3,
              }}
            >
              <span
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
              <span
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

          {/* Hover, drag or keyboard guide line */}
          {guideFrac !== undefined && (
            <span
              aria-hidden
              className="timeline-guide"
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${guideFrac * 100}%`,
                width: 1,
                borderLeft: `1px dashed ${token.colorTextSecondary}`,
                pointerEvents: "none",
                zIndex: 6,
              }}
            />
          )}

          {/* Playhead line, draggable handlebar and live time pill */}
          {cursorInView && cursorFrac !== undefined && shownCursor != null && (
            <>
              <span
                aria-hidden
                data-testid="timeline-cursor"
                className="timeline-playhead"
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: `${cursorFrac * 100}%`,
                  width: 2,
                  marginLeft: -1,
                  background: token.colorText,
                  pointerEvents: "none",
                  zIndex: 5,
                }}
              />
              <div
                aria-hidden
                data-testid="timeline-handlebar"
                className="timeline-handlebar"
                style={{
                  position: "absolute",
                  top: 0,
                  left: `${cursorFrac * 100}%`,
                  transform: clampTransform(cursorFrac),
                  width: 24,
                  height: geo.ruler,
                  borderRadius: 6,
                  background: token.colorText,
                  opacity: 0.92,
                  zIndex: 7,
                  pointerEvents: "auto",
                  cursor: "ew-resize",
                  boxShadow: token.boxShadowSecondary,
                }}
              />
              <div
                aria-hidden
                className="timeline-cursor-pill"
                style={{
                  position: "absolute",
                  top: 1,
                  left: `${cursorFrac * 100}%`,
                  transform: clampTransform(cursorFrac),
                  zIndex: 8,
                  padding: "0 6px",
                  height: 18,
                  lineHeight: "18px",
                  borderRadius: 4,
                  fontSize: 11,
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                  background: token.colorText,
                  color: token.colorBgContainer,
                  pointerEvents: "auto",
                  cursor: "ew-resize",
                }}
              >
                {timeLabel(shownCursor, timeConfig)}
              </div>
            </>
          )}

          {/* Live range label while dragging (Playback keeps its exact format) */}
          {liveRange && liveRange.end > liveRange.start && (
            <div
              aria-hidden
              className="timeline-live-range"
              style={{
                position: "absolute",
                top: 1,
                left: `${fractionOf((liveRange.start + liveRange.end) / 2, view.from, view.before) * 100}%`,
                transform: "translateX(-50%)",
                zIndex: 9,
                padding: "0 6px",
                height: 18,
                lineHeight: "18px",
                borderRadius: 4,
                fontSize: 11,
                fontVariantNumeric: "tabular-nums",
                whiteSpace: "nowrap",
                background: token.colorPrimary,
                color: "#fff",
                pointerEvents: "none",
              }}
            >
              {`${timeLabel(liveRange.start, timeConfig)} – ${timeLabel(liveRange.end, timeConfig)}`}
            </div>
          )}

          {loading && (
            <div className="timeline-loading" role="status" style={{ color: token.colorTextTertiary }}>
              Loading timeline…
            </div>
          )}
          {showEmpty && (
            <div className="timeline-empty" style={{ color: token.colorTextTertiary }}>
              {emptyMessage}
            </div>
          )}
        </div>

        {/* Hover, drag and keyboard tooltip */}
        {tooltip != null && tooltipFrac !== undefined && (
          <div
            role="tooltip"
            className="timeline-tooltip review-tooltip"
            style={{
              position: "absolute",
              top: 6,
              left: `${tooltipLeft}%`,
              transform: "translateX(-50%)",
              zIndex: 12,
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

      <TickLabels ticks={ticks} color={token.colorTextTertiary} clockFormatted={!!tickLabel} />

      <TimelineOverview
        dayFrom={dayFrom}
        dayBefore={dayBefore}
        view={view}
        events={events}
        motion={motion}
        recordings={recordings}
        selection={selection}
        cursor={shownCursor}
        compact={compact}
        timeConfig={timeConfig}
        onRecenter={panToCenter}
        onSeek={(time) => {
          setCursorTime(time);
          onSeek?.(time);
        }}
        onPreviewTime={setCursorTime}
      />
    </Flex>
  );
}
