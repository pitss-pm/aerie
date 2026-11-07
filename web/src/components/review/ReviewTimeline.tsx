// ReviewTimeline adapts the Review page's motion bins, event list and time
// selection to the shared seekable timeline. It keeps the Review workflow:
// click a motion bin or drag to select a range, click an event span to jump to
// its card, and use the keyboard to move the cursor, select and clear.

import { useCallback, useEffect, useRef, useState } from "react";
import type { Event } from "../../types";
import { BIN_SECONDS, binWindow, type MotionBin, type TimeConfig, type TimeSelection } from "../../lib/review";
import type { TimeRange } from "../../lib/timeline";
import Timeline from "../timeline/Timeline";

type Props = {
  bins: MotionBin[];
  events: Event[];
  from: number;
  before: number;
  selection?: TimeSelection;
  onSelectionChange: (selection: TimeSelection | undefined) => void;
  activeEventId?: string;
  onJumpToEvent: (event: Event) => void;
  compact?: boolean;
  timeConfig?: TimeConfig;
  // A rolling refresh moves from/before while this stays the same, so the
  // playhead and zoom survive; a day or range change resets them.
  resetKey?: string;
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
  compact = false,
  timeConfig,
  resetKey,
}: Props) {
  const [cursor, setCursor] = useState<number | null>(null);
  const reset = resetKey ?? `${from}|${before}`;
  const prevResetRef = useRef(reset);

  // Only a real range change starts with no playhead; sliding bounds keep it.
  useEffect(() => {
    if (prevResetRef.current === reset) return;
    prevResetRef.current = reset;
    setCursor(null);
  }, [reset]);

  // Keep the playhead inside the window when a rolling refresh slides it.
  const clampCursor = (time: number | null) => {
    if (time == null) return time;
    if (time < from) return from;
    if (time > before) return before;
    return time;
  };
  useEffect(() => {
    setCursor((current) => clampCursor(current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, before]);

  const range: TimeRange | undefined = selection ? { start: selection.start, end: selection.end } : undefined;

  const handleSelect = useCallback(
    (next: TimeRange, meta?: { source: "drag" | "bin" }) => {
      onSelectionChange({
        start: next.start,
        end: next.end,
        source: meta?.source === "bin" ? "bin" : "drag",
      });
    },
    [onSelectionChange],
  );

  // Dragging the handlebar or picking a time on the minimap seeks to that
  // time and filters the list to its motion bin, like clicking a bin does.
  const handleSeek = useCallback(
    (time: number) => {
      onSelectionChange(binWindow(time, from, before, BIN_SECONDS));
    },
    [onSelectionChange, from, before],
  );

  const clearSelection = useCallback(() => onSelectionChange(undefined), [onSelectionChange]);

  return (
    <Timeline
      from={from}
      before={before}
      events={events}
      motion={bins}
      selection={range}
      cursor={cursor}
      variant="review"
      compact={compact}
      ariaLabel="Motion and events timeline. Drag or use arrow keys to select a time range; Enter jumps to a nearby event."
      activeEventId={activeEventId}
      onCursorChange={setCursor}
      onSelectRange={handleSelect}
      onSeek={handleSeek}
      onClearSelection={clearSelection}
      onEventActivate={(event) => onJumpToEvent(event as Event)}
      timeConfig={timeConfig}
      resetKey={reset}
    />
  );
}
