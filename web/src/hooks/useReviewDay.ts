// useReviewDay loads one day of Review data: its events (filtered by camera and
// label) and its motion bins (filtered by camera), with the seconds the day spans.

import { useCallback } from "react";
import dayjs from "dayjs";
import { api } from "../api";
import type { Event } from "../types";
import { usePolling } from "./usePolling";

// One motion bin as /api/review/activity/motion returns it: unix seconds at the
// start of the bin, motion as a share of the busiest bin nearby, and the
// cameras that saw it (comma separated).
export type MotionBin = { start_time: number; motion: number; camera: string };

// The seconds [from, before) a local calendar day covers. Adding a day, rather
// than 24 hours, keeps it right on days that change clocks.
export function dayBounds(day: string): [number, number] {
  const start = dayjs(day).startOf("day");
  return [start.unix(), start.add(1, "day").unix()];
}

// query builds a query string, leaving out empty filters.
function query(params: Record<string, string | number | undefined>) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") q.set(key, String(value));
  }
  return q.toString();
}

// ofDay hides data loaded for another day, which usePolling keeps while it
// reloads, so a day change never shows the previous day's events.
function ofDay<T>(loaded: { day: string; list: T } | undefined, day: string): T | undefined {
  return loaded && loaded.day === day ? loaded.list : undefined;
}

export function useReviewDay(day: string, cameras: string[], labels: string[]) {
  const [from, before] = dayBounds(day);
  const cams = cameras.join(",");
  const labs = labels.join(",");

  const loadEvents = useCallback(
    async () => ({ day, list: await api<Event[]>("/api/events?" + query({ cameras: cams, labels: labs, after: from, before, limit: 100 })) }),
    [day, cams, labs, from, before],
  );
  const events = usePolling(loadEvents);

  // Five minute bins are a good width for a whole day: fine enough to see a
  // person walk past, few enough to draw every one of them.
  const loadMotion = useCallback(
    async () => ({ day, list: await api<MotionBin[]>("/api/review/activity/motion?" + query({ cameras: cams, after: from, before, scale: 300 })) }),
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
