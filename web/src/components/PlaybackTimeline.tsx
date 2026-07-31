// PlaybackTimeline adapts the Playback page's recordings, motion bins, events,
// cursor and selected range to the shared seekable timeline. Keeping this
// small adapter preserves the page's range-based callbacks and aria label. It
// also reports when the handlebar/minimap is being scrubbed (so the page can
// pause and defer the HLS seek until release) and redos the shared
// timeline's time labels into the configured clock/timezone.

import { useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { clockTextConverter, type MotionBin, type PlaybackClock, type Recording } from "../lib/playback";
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
  /** Config clock; when it differs from the shared timeline's 24h browser clock the labels are rewritten. */
  clock?: PlaybackClock;
  /** Called when a pointer drag on the timeline starts moving the cursor (scrubbing) and when it ends. */
  onScrubbing?: (active: boolean, time: number | null) => void;
};

// The last raw value seen for each rewritten text node and attribute, so
// running the adapter again over already converted DOM never converts twice
// (React re-renders leave the node alone when the text did not change).
const rawText = new WeakMap<Text, { raw: string; out: string }>();
const rawAttrs = new WeakMap<Element, Map<string, { raw: string; out: string }>>();

function redoTimes(root: HTMLElement, convert: (text: string) => string) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  for (const node of nodes) {
    const value = node.nodeValue ?? "";
    const seen = rawText.get(node);
    if (seen && seen.out === value) continue;
    const raw = seen && value === seen.raw ? seen.raw : value;
    const out = convert(raw);
    if (out !== raw) node.nodeValue = out;
    rawText.set(node, { raw, out });
  }
  const elements = root.querySelectorAll<HTMLElement>("[aria-label], [aria-valuetext], [title]");
  for (const el of elements) {
    let seen = rawAttrs.get(el);
    if (!seen) {
      seen = new Map();
      rawAttrs.set(el, seen);
    }
    for (const attr of ["aria-label", "aria-valuetext", "title"]) {
      const value = el.getAttribute(attr);
      if (!value) continue;
      const prev = seen.get(attr);
      if (prev && prev.out === value) continue;
      const raw = prev && value === prev.raw ? prev.raw : value;
      const out = convert(raw);
      if (out !== raw) el.setAttribute(attr, out);
      seen.set(attr, { raw, out });
    }
  }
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
  onEventActivate,
  loading,
  emptyMessage,
  clock,
  onScrubbing,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef(false);
  const hour12 = clock?.hour12;
  const timezone = clock?.timezone;

  // The shared timeline draws times in the browser's 24 hour clock. When the
  // configured clock or timezone differs, redo the rendered text and aria
  // labels after each render.
  useEffect(() => {
    const root = wrapRef.current;
    if (!root) return;
    const convert = clockTextConverter(clock ? { hour12: !!hour12, timezone } : undefined, from, before);
    if (!convert) return;
    const observer = new MutationObserver(() => {
      observer.disconnect();
      redoTimes(root, convert);
      observer.observe(root, { childList: true, subtree: true, characterData: true });
    });
    redoTimes(root, convert);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hour12, timezone, from, before]);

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
      ref={wrapRef}
      data-playback-timeline="true"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      {hour12 && <style>{".timeline-tick-label:nth-of-type(even){display:none}"}</style>}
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
      />
    </div>
  );
}
