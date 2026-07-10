// PlaybackTimeline adapts the Playback page's recordings, motion bins, events,
// cursor and selected range to the shared seekable timeline. Keeping this small
// adapter preserves the page's range-based callbacks and aria label.

import type { MotionBin, Recording } from "../lib/playback";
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
}: Props) {
  const range = selection ? { start: selection.from, end: selection.to } : undefined;
  return (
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
      onCursorChange={onMoveCursor}
      onSeek={onSeek}
      onSelectRange={(next) => onSelectRange({ from: next.start, to: next.end })}
      onClearSelection={onClearSelection}
      onEventActivate={onEventActivate}
    />
  );
}
