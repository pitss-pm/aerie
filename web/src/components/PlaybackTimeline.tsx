// PlaybackTimeline is a 24 hour strip of one day: recording coverage, motion,
// event markers, the selected range and the cursor. Clicking seeks, dragging
// selects a range, and the keyboard can move the cursor and clear the range.

import { useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { Button, Flex, Grid, Space, Tooltip, Typography, theme } from "antd";
import { CloseOutlined } from "@ant-design/icons";
import {
  MOTION_SCALE,
  hourOf,
  length,
  motionBins,
  pct,
  rangeLabel,
  recordingAt,
  recordingEnd,
  snapRange,
  timeAtPct,
  timeOf,
  type EventMark,
  type MotionBin,
  type PlaybackRange,
  type Recording,
} from "../lib/playback";

type Props = {
  from: number;
  before: number;
  recordings: Recording[];
  motion: MotionBin[];
  events: EventMark[];
  cursor: number | null;
  selection: PlaybackRange | null;
  onSeek: (t: number) => void;
  onMoveCursor: (t: number) => void;
  onSelectRange: (range: PlaybackRange) => void;
  onClearSelection: () => void;
};

type Drag = { anchor: number; current: number; startX: number; moved: boolean };

const TRACK_HEIGHT = 92;
const BAR_TOP = 26;
const BAR_HEIGHT = 30;
const MOTION_BOTTOM = 6;
const MOTION_HEIGHT = 24;

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <Space size={4} align="center">
      <span aria-hidden style={{ width: 8, height: 8, borderRadius: 2, background: color, display: "inline-block" }} />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
    </Space>
  );
}

export default function PlaybackTimeline({
  from,
  before,
  recordings,
  motion,
  events,
  cursor,
  selection,
  onSeek,
  onMoveCursor,
  onSelectRange,
  onClearSelection,
}: Props) {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const trackRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDrag = (d: Drag | null) => {
    dragRef.current = d;
    setDragState(d);
  };

  // Slots and bars are derived from the day's data.
  const slots = useMemo(() => motionBins(motion, from, before), [motion, from, before]);
  const coverage = useMemo(
    () =>
      recordings
        .map((r) => {
          const start = Math.max(from, r.start_time);
          const end = Math.min(before, recordingEnd(r));
          if (end <= start) return null;
          const left = pct(start, from, before);
          const right = pct(end, from, before);
          return { r, left, width: Math.max(right - left, 0.25), end };
        })
        .filter((x): x is { r: Recording; left: number; width: number; end: number } => x !== null),
    [recordings, from, before],
  );
  const markers = useMemo(
    () => events.filter((e) => e.start_time >= from && e.start_time <= before),
    [events, from, before],
  );

  // The range being dragged, shown live, or else the committed selection.
  const liveRange = drag && drag.moved ? snapRange(drag.anchor, drag.current) : null;
  const shownRange = liveRange ?? selection;
  const showCursor = cursor != null && cursor >= from && cursor <= before;
  const hoverRec = hover != null ? recordingAt(recordings, hover) : undefined;
  const hoverBin = hover != null ? slots[Math.floor((hover - from) / MOTION_SCALE)] : null;

  const timeAt = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return from;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return from;
    const p = ((clientX - rect.left) / rect.width) * 100;
    return Math.round(timeAtPct(p, from, before));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const t = timeAt(e.clientX);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // pointer capture is optional
    }
    setDrag({ anchor: t, current: t, startX: e.clientX, moved: false });
    setHover(t);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const t = timeAt(e.clientX);
    setHover(t);
    const d = dragRef.current;
    if (!d) return;
    setDrag({ ...d, current: t, moved: d.moved || Math.abs(e.clientX - d.startX) >= 3 });
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // pointer capture is optional
    }
    const t = timeAt(e.clientX);
    setDrag(null);
    if (d.moved && Math.abs(t - d.anchor) >= 1) {
      onSelectRange(snapRange(d.anchor, t));
    } else {
      onSeek(d.anchor);
    }
  };

  const onPointerCancel = () => setDrag(null);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const back = e.key === "ArrowLeft" || e.key === "PageUp";
    const base = cursor ?? (back ? before : from);
    const step = e.shiftKey ? 300 : 60;
    switch (e.key) {
      case "ArrowLeft":
        onMoveCursor(Math.max(from, base - step));
        break;
      case "ArrowRight":
        onMoveCursor(Math.min(before, base + step));
        break;
      case "PageUp":
        onMoveCursor(Math.max(from, base - 3600));
        break;
      case "PageDown":
        onMoveCursor(Math.min(before, base + 3600));
        break;
      case "Home":
        onMoveCursor(from);
        break;
      case "End":
        onMoveCursor(before);
        break;
      case "Enter":
      case " ":
        onSeek(base);
        break;
      case "Escape":
        if (!selection) return;
        onClearSelection();
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  // Hour ticks: every three hours on wide screens, every six on phones.
  const tickFractions = screens.md ? [0, 1 / 8, 2 / 8, 3 / 8, 4 / 8, 5 / 8, 6 / 8, 7 / 8, 1] : [0, 0.25, 0.5, 0.75, 1];

  const ariaNow = cursor ?? from;
  const ariaText =
    cursor != null
      ? `${timeOf(cursor)}, ${recordingAt(recordings, cursor) ? "recorded" : "no recording"}`
      : "No time selected";

  const clampTransform = (left: number) => (left < 12 ? "none" : left > 88 ? "translateX(-100%)" : "translateX(-50%)");

  const cursorPill: CSSProperties = {
    position: "absolute",
    top: 1,
    left: `${pct(ariaNow, from, before)}%`,
    transform: clampTransform(pct(ariaNow, from, before)),
    zIndex: 6,
    padding: "0 5px",
    height: 18,
    lineHeight: "18px",
    borderRadius: 4,
    fontSize: 11,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    background: token.colorText,
    color: token.colorBgContainer,
    pointerEvents: "none",
  };

  return (
    <Flex vertical gap={8}>
      <Flex justify="space-between" align="center" wrap gap={8}>
        <Space size={12} wrap>
          <Legend color={token.colorPrimary} label="Recording" />
          <Legend color={token.colorWarning} label="Motion" />
          <Legend color={token.colorError} label="Event" />
          {cursor != null && (
            <Typography.Text type="secondary" style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
              Cursor {timeOf(cursor)}
            </Typography.Text>
          )}
        </Space>
        {selection && (
          <Space size={8} wrap>
            <Typography.Text style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
              {rangeLabel(selection.from, selection.to)} · {length(selection.to - selection.from)}
            </Typography.Text>
            <Button size="small" icon={<CloseOutlined />} onClick={onClearSelection}>
              Clear selection
            </Button>
          </Space>
        )}
      </Flex>

      <div>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="Recording timeline"
          aria-valuemin={from}
          aria-valuemax={before}
          aria-valuenow={ariaNow}
          aria-valuetext={ariaText}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onPointerLeave={() => {
            if (!dragRef.current) setHover(null);
          }}
          onKeyDown={onKeyDown}
          style={{
            position: "relative",
            height: TRACK_HEIGHT,
            background: token.colorFillQuaternary,
            borderRadius: token.borderRadius,
            touchAction: "none",
            userSelect: "none",
            cursor: "crosshair",
          }}
        >
          {/* Hour grid lines */}
          {Array.from({ length: 25 }, (_, h) => (
            <span
              key={`grid-${h}`}
              aria-hidden
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${(h / 24) * 100}%`,
                width: 1,
                background: token.colorBorderSecondary,
                opacity: h % 3 === 0 ? 0.9 : 0.45,
                pointerEvents: "none",
              }}
            />
          ))}

          {/* Recording coverage */}
          {coverage.map(({ r, left, width }) => (
            <div
              key={r.id}
              aria-hidden
              style={{
                position: "absolute",
                top: BAR_TOP,
                left: `${left}%`,
                width: `${width}%`,
                height: BAR_HEIGHT,
                background: token.colorPrimary,
                opacity: 0.82,
                borderRadius: 3,
                overflow: "hidden",
                pointerEvents: "none",
              }}
            >
              {r.motion > 0 && (
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: 4,
                    background: token.colorWarning,
                  }}
                />
              )}
            </div>
          ))}

          {/* Motion bars */}
          {motion.map((b) => {
            if (!(b.motion > 0) || b.start_time + MOTION_SCALE <= from || b.start_time >= before) return null;
            const start = Math.max(from, b.start_time);
            const end = Math.min(before, b.start_time + MOTION_SCALE);
            const left = pct(start, from, before);
            const width = Math.max(pct(end, from, before) - left, 0.25);
            const height = 4 + (Math.min(100, b.motion) / 100) * (MOTION_HEIGHT - 4);
            return (
              <span
                key={`motion-${b.start_time}-${b.camera}`}
                aria-hidden
                style={{
                  position: "absolute",
                  bottom: MOTION_BOTTOM,
                  left: `${left}%`,
                  width: `${width}%`,
                  height,
                  background: token.colorWarning,
                  opacity: 0.85,
                  borderRadius: 2,
                  pointerEvents: "none",
                }}
              />
            );
          })}

          {/* Event markers */}
          {markers.map((e, i) => (
            <Tooltip key={`${e.start_time}-${i}`} title={`${e.label} · ${timeOf(e.start_time)}`}>
              <button
                type="button"
                aria-label={`Event ${e.label} at ${timeOf(e.start_time)}`}
                onPointerDown={(ev) => ev.stopPropagation()}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onSeek(e.start_time);
                }}
                style={{
                  position: "absolute",
                  left: `${pct(e.start_time, from, before)}%`,
                  top: 2,
                  width: 16,
                  height: 16,
                  marginLeft: -8,
                  padding: 0,
                  border: 0,
                  background: "transparent",
                  display: "grid",
                  placeItems: "center",
                  cursor: "pointer",
                  zIndex: 4,
                }}
              >
                <span
                  aria-hidden
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 2,
                    transform: "rotate(45deg)",
                    background: token.colorError,
                    boxShadow: `0 0 0 1.5px ${token.colorBgContainer}`,
                    display: "block",
                  }}
                />
              </button>
            </Tooltip>
          ))}

          {/* Selected range */}
          {shownRange && shownRange.to > shownRange.from && (
            <div
              aria-hidden
              data-testid="timeline-selection"
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${pct(shownRange.from, from, before)}%`,
                width: `${Math.max(pct(shownRange.to, from, before) - pct(shownRange.from, from, before), 0.4)}%`,
                background: token.colorPrimaryBg,
                borderLeft: `2px solid ${token.colorPrimary}`,
                borderRight: `2px solid ${token.colorPrimary}`,
                borderRadius: 2,
                pointerEvents: "none",
                zIndex: 2,
              }}
            />
          )}

          {/* Hover line and tooltip */}
          {hover != null && !drag && (
            <>
              <span
                aria-hidden
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: `${pct(hover, from, before)}%`,
                  width: 1,
                  background: token.colorTextTertiary,
                  pointerEvents: "none",
                  zIndex: 3,
                }}
              />
              <div
                role="tooltip"
                style={{
                  position: "absolute",
                  top: 1,
                  left: `${pct(hover, from, before)}%`,
                  transform: clampTransform(pct(hover, from, before)),
                  zIndex: 7,
                  padding: "1px 6px",
                  borderRadius: 4,
                  fontSize: 11,
                  lineHeight: "18px",
                  whiteSpace: "nowrap",
                  background: token.colorBgElevated,
                  color: token.colorText,
                  boxShadow: token.boxShadowSecondary,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  pointerEvents: "none",
                }}
              >
                {`${timeOf(hover)} · ${
                  hoverRec
                    ? `Recording · ${length(recordingEnd(hoverRec) - hoverRec.start_time)}${hoverRec.motion > 0 ? ` · motion ${hoverRec.motion}` : ""}`
                    : hoverBin && hoverBin.motion > 0
                      ? `Motion ${Math.round(hoverBin.motion)}%`
                      : "No recording"
                }`}
              </div>
            </>
          )}

          {/* Cursor */}
          {showCursor && (
            <>
              <span
                aria-hidden
                data-testid="timeline-cursor"
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: `${pct(ariaNow, from, before)}%`,
                  width: 2,
                  marginLeft: -1,
                  background: token.colorText,
                  pointerEvents: "none",
                  zIndex: 5,
                }}
              />
              <div aria-hidden style={cursorPill}>
                {timeOf(ariaNow)}
              </div>
            </>
          )}

          {/* Live drag range label */}
          {liveRange && liveRange.to > liveRange.from && (
            <div
              aria-hidden
              style={{
                position: "absolute",
                top: 1,
                left: `${pct((liveRange.from + liveRange.to) / 2, from, before)}%`,
                transform: "translateX(-50%)",
                zIndex: 8,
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
              {`${timeOf(liveRange.from)} – ${timeOf(liveRange.to)}`}
            </div>
          )}
        </div>

        {/* Time labels */}
        <div style={{ position: "relative", height: 18, marginTop: 4 }}>
          {tickFractions.map((f, i) => {
            const at = from + f * (before - from);
            const label = i === tickFractions.length - 1 ? "24:00" : hourOf(at);
            const left = f * 100;
            return (
              <span
                key={f}
                aria-hidden
                style={{
                  position: "absolute",
                  left: `${left}%`,
                  transform: left === 0 ? undefined : left === 100 ? "translateX(-100%)" : "translateX(-50%)",
                  fontSize: 11,
                  color: token.colorTextTertiary,
                  whiteSpace: "nowrap",
                }}
              >
                {label}
              </span>
            );
          })}
        </div>
      </div>
    </Flex>
  );
}
