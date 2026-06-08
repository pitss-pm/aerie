// useReviewDay loads one day of Review data: its events (filtered by camera,
// label and zone) and its motion bins (filtered by camera), with the seconds
// the day spans.

import { useCallback } from "react";
import { api } from "../api";
import type { Event } from "../types";
import { usePolling } from "./usePolling";
import { BIN_SECONDS, dayBounds, queryString } from "../lib/review";
import type { MotionBin } from "../lib/review";

export type { MotionBin };
export { dayBounds };

// ofDay hides data loaded for another day, which usePolling keeps while it
// reloads, so a day change never shows the previous day's events.
function ofDay<T>(loaded: { day: string; list: T } | undefined, day: string): T | undefined {
  return loaded && loaded.day === day ? loaded.list : undefined;
}

export function useReviewDay(day: string, cameras: string[], labels: string[], zones: string[] = []) {
  const [from, before] = dayBounds(day);
  const cams = cameras.join(",");
  const labs = labels.join(",");
  const zns = zones.join(",");

  const loadEvents = useCallback(
    async () => ({
      day,
      list: await api<Event[]>(
        "/api/events?" + queryString({ cameras: cams, labels: labs, zones: zns, after: from, before, limit: 100 }),
      ),
    }),
    [day, cams, labs, zns, from, before],
  );
  const events = usePolling(loadEvents);

  // Five minute bins are a good width for a whole day: fine enough to see a
  // person walk past, few enough to draw every one of them.
  const loadMotion = useCallback(
    async () => ({
      day,
      list: await api<MotionBin[]>(
        "/api/review/activity/motion?" + queryString({ cameras: cams, after: from, before, scale: BIN_SECONDS }),
      ),
    }),
    [day, cams, from, before],
  );
  const motion = usePolling(loadMotion);

  const eventList = ofDay(events.data, day);
  const motionList = ofDay(motion.data, day);
  return {
    from,
    before,
    events: {
      data: eventList,
      error: events.error,
      loading: events.loading || (eventList === undefined && !events.error),
      reload: events.reload,
    },
    motion: {
      data: motionList,
      error: motion.error,
      loading: motion.loading || (motionList === undefined && !motion.error),
      reload: motion.reload,
    },
  };
}
