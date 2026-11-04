// TimelineOverview is the full-day minimap under the shared timeline: event
// spans and motion bins of the whole day, the selected band, the playhead and
// the visible viewport window. Clicking seeks and centers the view on that
// time; dragging the viewport pans a zoomed window.

import { memo, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { theme } from "antd";
import {
  DRAG_THRESHOLD_PX,
  clamp,
  dayMotionSlots,
  eventColor,
  eventSpans,
  fractionOf,
  rangeLabelText,
  recordingSpans,
  timeAtPosition,
  timeLabel,
  type MotionBinLike,
  type RecordingLike,
  type TimeRange,
  type TimelineEvent,
  type ViewWindow,
} from "../../lib/timeline";
import type { TimeConfig } from "../../lib/review";

export type TimelineOverviewProps = {
  dayFrom: number;
  dayBefore: number;
  view: ViewWindow;
  events: TimelineEvent[];
  motion?: MotionBinLike[];
  recordings?: RecordingLike[];
  selection?: TimeRange | null;
  cursor?: number | null;
  compact?: boolean;
  ariaLabel?: string;
  timeConfig?: TimeConfig;
  onRecenter: (center: number) => void;
  onSeek: (time: number) => void;
  onPreviewTime?: (time: number) => void;
};

type MinimapDrag = {
  pointerId?: number;
  startX: number;
  startTime: number;
  center0: number;
  moved: boolean;
  grabbed: boolean;
};

function TimelineOverviewImpl({
  dayFrom,
  dayBefore,
  view,
  events,
  motion,
  recordings,
  selection,
  cursor,
  compact = false,
  ariaLabel = "Timeline overview",
  timeConfig,
  onRecenter,
  onSeek,
  onPreviewTime,
}: TimelineOverviewProps) {
  const { token } = theme.useToken();
  const ref = useRef<HTMLDivElement>(null);
  const dragRef = useRef<MinimapDrag | null>(null);
  const [dragging, setDragging] = useState(false);
  const compactMode = compact;

  const spans = useMemo(() => eventSpans(events, dayFrom, dayBefore, 1), [events, dayFrom, dayBefore]);
  const recordingMarks = useMemo(
    () => (recordings !== undefined ? recordingSpans(recordings, dayFrom, dayBefore) : []),
    [recordings, dayFrom, dayBefore],
  );
  const motionMarks = useMemo(() => {
    if (motion === undefined) return [];
    return dayMotionSlots(motion, dayFrom, dayBefore).filter((slot) => slot.motion > 0);
  }, [motion, dayFrom, dayBefore]);

  const daySpan = Math.max(1, dayBefore - dayFrom);
  const zoomed = view.span < daySpan - 0.5;
  const viewLeft = fractionOf(view.from, dayFrom, dayBefore);
  const viewRight = fractionOf(view.before, dayFrom, dayBefore);

  const timeAtClientX = (clientX: number): number => {
    const el = ref.current;
    if (!el) return dayFrom;
    const rect = el.getBoundingClientRect();
    return timeAtPosition(clientX, rect.left, rect.width, dayFrom, dayBefore, true);
  };

  const localCenter = (time: number): number => {
    if (!zoomed) return view.center;
    return clamp(time, dayFrom + view.span / 2, dayBefore - view.span / 2);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const time = timeAtClientX(e.clientX);
    const frac = fractionOf(time, dayFrom, dayBefore);
    const grabbed = zoomed && frac >= viewLeft && frac <= viewRight;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startTime: time,
      center0: view.center,
      moved: false,
      grabbed,
    };
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      /* pointer capture is optional */
    }
    if (zoomed && !grabbed) onRecenter(localCenter(time));
    setDragging(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const moved = d.moved || Math.abs(e.clientX - d.startX) >= DRAG_THRESHOLD_PX;
    if (moved) d.moved = true;
    const time = timeAtClientX(e.clientX);
    if (zoomed) {
      if (moved) {
        const nextCenter = d.grabbed ? d.center0 + (time - d.startTime) : time;
        onRecenter(localCenter(nextCenter));
      }
    } else {
      onPreviewTime?.(time);
    }
  };

  const finish = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const el = ref.current;
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (el) {
      try {
        el.releasePointerCapture?.(e.pointerId);
      } catch {
        /* pointer capture is optional */
      }
    }
    if (!d || cancelled) return;
    const time = timeAtClientX(e.clientX);
    if (cancelled) return;
    if (zoomed) {
      if (d.moved) return; // a drag pans the viewport
      onRecenter(localCenter(time));
      onSeek(time);
      return;
    }
    onSeek(time);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const base = cursor ?? view.center;
    const step = e.shiftKey ? 3600 : 300;
    let next: number | undefined;
    switch (e.key) {
      case "ArrowLeft":
        next = clamp(base - step, dayFrom, dayBefore);
        onPreviewTime?.(next);
        if (zoomed) onRecenter(localCenter(next));
        break;
      case "ArrowRight":
        next = clamp(base + step, dayFrom, dayBefore);
        onPreviewTime?.(next);
        if (zoomed) onRecenter(localCenter(next));
        break;
      case "Home":
        next = dayFrom;
        onPreviewTime?.(next);
        if (zoomed) onRecenter(localCenter(next));
        break;
      case "End":
        next = dayBefore;
        onPreviewTime?.(next);
        if (zoomed) onRecenter(localCenter(next));
        break;
      case "Enter":
      case " ":
        onSeek(base);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const ariaNow = Math.round(cursor ?? view.center);
  const height = compactMode ? 26 : 34;
  const eventTop = compactMode ? 9 : 12;
  const eventHeight = compactMode ? 6 : 8;
  const wrapperStyle: CSSProperties = {
    position: "relative",
    height,
    borderRadius: 8,
    border: `1px solid ${token.colorBorderSecondary}`,
    background: token.colorFillQuaternary,
    overflow: "hidden",
    touchAction: "none",
    userSelect: "none",
    cursor: dragging ? "grabbing" : zoomed ? "grab" : "pointer",
    outline: "none",
  };

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={ariaLabel}
      aria-valuemin={Math.round(dayFrom)}
      aria-valuemax={Math.round(dayBefore)}
      aria-valuenow={ariaNow}
      aria-valuetext={`${rangeLabelText(view.from, view.before, timeConfig)} shown${cursor != null ? `, playhead ${timeLabel(cursor, timeConfig)}` : ""}`}
      className={`timeline-minimap${compactMode ? " timeline-minimap--compact" : ""}`}
      style={wrapperStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, true)}
      onKeyDown={onKeyDown}
    >
      {recordingMarks.map((mark) => (
        <span
          key={`rec-${mark.recording.id}`}
          aria-hidden
          className="timeline-minimap-recording"
          style={{
            position: "absolute",
            left: `${mark.startFrac * 100}%`,
            width: `${Math.max((mark.endFrac - mark.startFrac) * 100, 0.3)}%`,
            bottom: 0,
            height: compactMode ? 4 : 5,
            background: token.colorPrimary,
            opacity: 0.35,
            pointerEvents: "none",
          }}
        />
      ))}

      {motionMarks.map((slot) => (
        <span
          key={`mm-${slot.index}`}
          aria-hidden
          className="timeline-minimap-motion"
          style={{
            position: "absolute",
            left: `${fractionOf(slot.at, dayFrom, dayBefore) * 100}%`,
            width: `max(0.25%, ${(300 / daySpan) * 100}%)`,
            bottom: compactMode ? 4 : 5,
            height: `${Math.max(4, Math.min(10, (slot.motion / 100) * (compactMode ? 8 : 10)))}px`,
            background: token.colorWarning,
            opacity: 0.65,
            pointerEvents: "none",
          }}
        />
      ))}

      {spans.map((span, i) => {
        const color = eventColor(span.event.label, token.colorPrimary);
        const left = span.startFrac * 100;
        return (
          <span
            key={span.event.id ?? `${span.event.start_time}-${span.event.label}-${i}`}
            aria-hidden
            className="timeline-minimap-event"
            data-label={span.event.label}
            style={{
              position: "absolute",
              left: `min(${left}%, calc(100% - 3px))`,
              width: `max(3px, ${(span.endFrac - span.startFrac) * 100}%)`,
              top: eventTop,
              height: eventHeight,
              background: color,
              backgroundImage: span.ongoing
                ? "repeating-linear-gradient(135deg, rgba(255,255,255,.42) 0 2px, transparent 2px 5px)"
                : undefined,
              borderRadius: 2,
              opacity: span.ongoing ? 0.9 : 0.92,
              pointerEvents: "none",
            }}
          />
        );
      })}

      {selection && selection.end > selection.start && (
        <span
          aria-hidden
          className="timeline-minimap-selection"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${fractionOf(selection.start, dayFrom, dayBefore) * 100}%`,
            width: `${Math.max(
              (fractionOf(selection.end, dayFrom, dayBefore) - fractionOf(selection.start, dayFrom, dayBefore)) * 100,
              0.3,
            )}%`,
            background: token.colorPrimaryBg,
            borderLeft: `1px solid ${token.colorPrimary}`,
            borderRight: `1px solid ${token.colorPrimary}`,
            opacity: 0.9,
            pointerEvents: "none",
            zIndex: 2,
          }}
        />
      )}

      {cursor != null && cursor >= dayFrom && cursor <= dayBefore && (
        <span
          aria-hidden
          className="timeline-minimap-cursor"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${fractionOf(cursor, dayFrom, dayBefore) * 100}%`,
            width: 1,
            background: token.colorText,
            opacity: 0.75,
            pointerEvents: "none",
            zIndex: 3,
          }}
        />
      )}

      <span
        aria-hidden
        data-testid="timeline-viewport"
        className="timeline-minimap-viewport"
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: `${viewLeft * 100}%`,
          width: `${Math.max((viewRight - viewLeft) * 100, 0)}%`,
          boxSizing: "border-box",
          border: `1.5px solid ${zoomed ? token.colorPrimary : token.colorBorder}`,
          background: zoomed ? token.colorPrimaryBg : "transparent",
          borderRadius: 6,
          opacity: zoomed ? 1 : 0.55,
          pointerEvents: "none",
          zIndex: 4,
        }}
      />
    </div>
  );
}

const TimelineOverview = memo(TimelineOverviewImpl);
export default TimelineOverview;
