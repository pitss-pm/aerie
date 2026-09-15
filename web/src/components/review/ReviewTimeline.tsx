// ReviewTimeline adapts the Review page's motion bins, event list and time
// selection to the shared seekable timeline. It keeps the Review workflow:
// click a motion bin or drag to select a range, click an event span to jump to
// its card, and use the keyboard to move the cursor, select and clear.

import { useCallback, useEffect, useState } from "react";
import type { Event } from "../../types";
import { BIN_SECONDS, binWindow, type MotionBin, type TimeSelection } from "../../lib/review";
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
}: Props) {
  const [cursor, setCursor] = useState<number | null>(null);

  // A new range starts with no playhead.
  useEffect(() => {
    setCursor(null);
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
    />
  );
}
