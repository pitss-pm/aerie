// PlaybackTimeline adapts the Playback page's recordings, motion bins, events,
// cursor and selected range to the shared seekable timeline. Keeping this
// small adapter preserves the page's range-based callbacks and aria label. It
// also reports when the handlebar/minimap is being scrubbed (so the page can
// pause and defer the HLS seek until release) and passes the configured clock
// and timezone to the shared timeline.

import { useMemo, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  browserTimeZone,
  validTimeZone,
  type MotionBin,
  type PlaybackClock,
  type Recording,
} from "../lib/playback";
import type { TimelineEvent } from "../lib/timeline";
import Timeline from "./timeline/Timeline";

type Props = {
  from: number;
  before: number;
  recordings: Recording[];
  motion: MotionBin[];
  events: TimelineEvent[];
  cursor: number | null;
  selection: { from: number; to: number } | null;
  onSeek: (t: number) => void;
  onMoveCursor: (t: number) => void;
  onSelectRange: (range: { from: number; to: number }) => void;
  onClearSelection: () => void;
  onEventActivate?: (event: TimelineEvent) => void;
  loading?: boolean;
  emptyMessage?: string;
  /** Config clock; when it differs from the shared timeline's 24h browser clock the labels are converted. */
  clock?: PlaybackClock;
  /** Called when a pointer drag on the timeline starts moving the cursor (scrubbing) and when it ends. */
  onScrubbing?: (active: boolean, time: number | null) => void;
};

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
  onEventActivate,
  loading,
  emptyMessage,
  clock,
  onScrubbing,
}: Props) {
  const pressedRef = useRef(false);
  const timeConfig = useMemo(
    () =>
      clock
        ? { timezone: validTimeZone(clock.timezone) ?? browserTimeZone(), hour12: !!clock.hour12 }
        : undefined,
    [clock],
  );

  const onPointerDown = (_e: ReactPointerEvent<HTMLDivElement>) => {
    pressedRef.current = true;
  };
  const onPointerEnd = () => {
    if (!pressedRef.current) return;
    pressedRef.current = false;
    onScrubbing?.(false, null);
  };
  const handleMoveCursor = (t: number) => {
    if (pressedRef.current) onScrubbing?.(true, t);
    onMoveCursor(t);
  };
  const handleSeek = (t: number) => {
    pressedRef.current = false;
    onScrubbing?.(false, null);
    onSeek(t);
  };
  const handleSelectRange = (next: { from: number; to: number }) => {
    pressedRef.current = false;
    onScrubbing?.(false, null);
    onSelectRange(next);
  };

  const range = selection ? { start: selection.from, end: selection.to } : undefined;
  return (
    <div
      data-playback-timeline="true"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <Timeline
        from={from}
        before={before}
        events={events}
        motion={motion}
        recordings={recordings}
        selection={range}
        cursor={cursor}
        variant="playback"
        ariaLabel="Recording timeline"
        loading={loading}
        emptyMessage={emptyMessage}
        onCursorChange={handleMoveCursor}
        onSeek={handleSeek}
        onSelectRange={(next) => handleSelectRange({ from: next.start, to: next.end })}
        onClearSelection={onClearSelection}
        onEventActivate={onEventActivate}
        timeConfig={timeConfig}
      />
    </div>
  );
}
