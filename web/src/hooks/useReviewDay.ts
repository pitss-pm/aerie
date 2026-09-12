// useReviewDay loads one Review range: its events (filtered by camera and
// label, all up to the node's 500 event limit) and its motion bins (filtered
// by camera), with the seconds the range spans. It polls every 30 seconds
// while visible and reports which event ids arrived after the first load, so
// the page can show the "New Items To Review" banner.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Event } from "../types";
import { usePolling } from "./usePolling";
import {
  BIN_SECONDS,
  REVIEW_EVENT_LIMIT,
  REVIEW_REFRESH_MS,
  dayBounds,
  queryString,
} from "../lib/review";
import type { MotionBin } from "../lib/review";

export type { MotionBin };
export { dayBounds, REVIEW_EVENT_LIMIT, REVIEW_REFRESH_MS };

export type ReviewWindow = { key: string; from: number; before: number };
export type ReviewRange = string | ReviewWindow;

function resolveRange(range: ReviewRange): ReviewWindow {
  if (typeof range === "string") {
    const [from, before] = dayBounds(range);
    return { key: `day:${range}`, from, before };
  }
  return range;
}

// ofKey hides data loaded for another range (or filter set), which usePolling
// keeps while it reloads, so changing day or filters never shows stale rows.
function ofKey<T>(loaded: { key: string; list: T } | undefined, key: string): T | undefined {
  return loaded && loaded.key === key ? loaded.list : undefined;
}

export function useReviewDay(
  rangeInput: ReviewRange,
  cameras: string[],
  labels: string[],
  options: { refreshMs?: number; enabled?: boolean } = {},
) {
  const range = resolveRange(rangeInput);
  const { key: rangeKey, from, before } = range;
  const refreshMs = options.refreshMs ?? REVIEW_REFRESH_MS;
  const enabled = options.enabled ?? true;
  const cams = cameras.join(",");
  const labs = labels.join(",");
  const eventsKey = `${rangeKey}|${cams}|${labs}`;
  const motionKey = `${rangeKey}|${cams}`;

  // Track requests in flight so a retry after an error shows the loading
  // skeleton again instead of keeping the old error on screen.
  const eventsPending = useRef(0);
  const motionPending = useRef(0);
  const [eventsBusy, setEventsBusy] = useState(true);
  const [motionBusy, setMotionBusy] = useState(true);

  const loadEvents = useCallback(async () => {
    // Wait for /api/config to settle so the first request already carries the
    // configured timezone instead of fetching twice.
    if (!enabled) return new Promise<{ key: string; list: Event[] }>(() => {});
    eventsPending.current += 1;
    setEventsBusy(true);
    try {
      const list = await api<Event[]>(
        "/api/events?" +
          queryString({ cameras: cams, labels: labs, after: from, before, limit: REVIEW_EVENT_LIMIT }),
      );
      return { key: eventsKey, list };
    } finally {
      eventsPending.current = Math.max(0, eventsPending.current - 1);
      if (eventsPending.current === 0) setEventsBusy(false);
    }
  }, [enabled, eventsKey, cams, labs, from, before]);
  const events = usePolling(loadEvents, refreshMs);

  // Five minute bins are a good width for a whole day: fine enough to see a
  // person walk past, few enough to draw every one of them.
  const loadMotion = useCallback(async () => {
    if (!enabled) return new Promise<{ key: string; list: MotionBin[] }>(() => {});
    motionPending.current += 1;
    setMotionBusy(true);
    try {
      const list = await api<MotionBin[]>(
        "/api/review/activity/motion?" + queryString({ cameras: cams, after: from, before, scale: BIN_SECONDS }),
      );
      return { key: motionKey, list };
    } finally {
      motionPending.current = Math.max(0, motionPending.current - 1);
      if (motionPending.current === 0) setMotionBusy(false);
    }
  }, [enabled, motionKey, cams, from, before]);
  const motion = usePolling(loadMotion, refreshMs);

  const eventList = ofKey(events.data, eventsKey);
  const motionList = ofKey(motion.data, motionKey);

  // Track events that arrived after the first load of this view, for the
  // "New Items To Review" banner. Changing the range or filters resets the
  // baseline; polling or Reload adds genuinely new ids.
  const baselineRef = useRef<{ key: string; ids: Set<string> } | undefined>(undefined);
  const [newIds, setNewIds] = useState<string[]>([]);
  useEffect(() => {
    if (!eventList) return;
    const ids = eventList.map((e) => e.id);
    const base = baselineRef.current;
    if (!base || base.key !== eventsKey) {
      baselineRef.current = { key: eventsKey, ids: new Set(ids) };
      setNewIds((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const fresh = ids.filter((id) => !base.ids.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) base.ids.add(id);
    setNewIds((prev) => {
      const merged = [...prev];
      for (const id of fresh) if (!merged.includes(id)) merged.push(id);
      return merged;
    });
  }, [eventList, eventsKey]);

  const acknowledgeNewEvents = useCallback(() => setNewIds([]), []);

  const eventsError = eventList === undefined && eventsBusy ? undefined : events.error;
  const motionError = motionList === undefined && motionBusy ? undefined : motion.error;

  return {
    from,
    before,
    events: {
      data: eventList,
      error: eventsError,
      loading: eventList === undefined && !eventsError,
      reload: events.reload,
    },
    motion: {
      data: motionList,
      error: motionError,
      loading: motionList === undefined && !motionError,
      reload: motion.reload,
    },
    newEventCount: newIds.length,
    acknowledgeNewEvents,
  };
}
