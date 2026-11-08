// usePlaybackDay loads one camera's data for one day of Playback: its
// recordings, the per-hour summary, the days that have recordings (for the
// calendar dots), the days with events, the motion bins and the events of the
// day. Every query carries its own error and loading state so a failure is
// never shown as an empty day.

import { useCallback } from "react";
import { api } from "../api";
import type { Event } from "../types";
import { usePolling } from "./usePolling";
import {
  browserTimeZone,
  dayBounds,
  eventDaysFromSummary,
  type EventSummaryGroup,
  type MotionBin,
  type Recording,
  type SummaryDay,
} from "../lib/playback";

const EMPTY_RECORDINGS: Recording[] = [];
const EMPTY_DAYS: Record<string, boolean> = {};
const EMPTY_EVENT_DAYS: Record<string, number> = {};
const EMPTY_MOTION: MotionBin[] = [];
const EMPTY_EVENTS: Event[] = [];

// PLAYBACK_EVENT_LIMIT is the most events the node keeps; ask for all of them
// so the timeline is not cut off at the API's default 100.
export const PLAYBACK_EVENT_LIMIT = 500;

// ofKey hides data loaded for another camera or day, which usePolling keeps
// while it reloads, so a day or camera change never shows stale data.
type Loaded<T> = { key: string; list?: T; error?: string };

// settle tags each result (or failure) with the camera/day/timezone key that
// produced it, so an error from the previous day or camera can never surface
// for the new one while its request is still in flight.
async function settle<T>(key: string, work: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { key, list: await work() };
  } catch (e) {
    return { key, error: e instanceof Error ? e.message : String(e) };
  }
}

function readLoaded<T>(loaded: Loaded<T> | undefined, key: string): { data?: T; error?: string } {
  if (!loaded || loaded.key !== key) return {};
  return { data: loaded.list, error: loaded.error };
}

type Section<T> = {
  data: T | undefined;
  error?: string;
  loading: boolean;
  reload: () => void;
};

export function usePlaybackDay(camera: string | undefined, day: string, timezone?: string) {
  const [from, before] = dayBounds(day, timezone);
  const tz = timezone?.trim() || browserTimeZone();
  const key = `${camera ?? ""}|${day}|${tz}`;
  const camKey = `${camera ?? ""}|${tz}`;

  const loadRecordings = useCallback(async (): Promise<Loaded<Recording[]>> => {
    if (!camera) return { key, list: EMPTY_RECORDINGS };
    return settle(key, () =>
      api<Recording[]>(`/api/${encodeURIComponent(camera)}/recordings?after=${from}&before=${before}`),
    );
  }, [camera, key, from, before]);
  const recordings = usePolling(loadRecordings, 30000);

  const loadSummary = useCallback(async (): Promise<Loaded<SummaryDay[]>> => {
    if (!camera) return { key, list: [] as SummaryDay[] };
    return settle(key, () =>
      api<SummaryDay[]>(`/api/${encodeURIComponent(camera)}/recordings/summary?timezone=${encodeURIComponent(tz)}`),
    );
  }, [camera, key, tz]);
  const summary = usePolling(loadSummary, 60000);

  const loadDays = useCallback(async (): Promise<Loaded<Record<string, boolean>>> => {
    if (!camera) return { key: camKey, list: EMPTY_DAYS };
    return settle(camKey, () =>
      api<Record<string, boolean>>(
        `/api/recordings/summary?timezone=${encodeURIComponent(tz)}&cameras=${encodeURIComponent(camera)}`,
      ),
    );
  }, [camera, camKey, tz]);
  const days = usePolling(loadDays, 60000);

  const loadEventDays = useCallback(async (): Promise<Loaded<Record<string, number>>> => {
    if (!camera) return { key: camKey, list: EMPTY_EVENT_DAYS };
    return settle(camKey, async () => {
      const groups = await api<EventSummaryGroup[]>(
        `/api/events/summary?timezone=${encodeURIComponent(tz)}`,
      );
      return eventDaysFromSummary(groups, camera);
    });
  }, [camera, camKey, tz]);
  const eventDays = usePolling(loadEventDays, 60000);

  const loadMotion = useCallback(async (): Promise<Loaded<MotionBin[]>> => {
    if (!camera) return { key, list: EMPTY_MOTION };
    return settle(key, () =>
      api<MotionBin[]>(
        `/api/review/activity/motion?cameras=${encodeURIComponent(camera)}&after=${from}&before=${before}&scale=300`,
      ),
    );
  }, [camera, key, from, before]);
  const motion = usePolling(loadMotion, 60000);

  const loadEvents = useCallback(async (): Promise<Loaded<Event[]>> => {
    if (!camera) return { key, list: EMPTY_EVENTS };
    return settle(key, () =>
      api<Event[]>(
        `/api/events?cameras=${encodeURIComponent(camera)}&after=${from}&before=${before}&limit=${PLAYBACK_EVENT_LIMIT}`,
      ),
    );
  }, [camera, key, from, before]);
  const events = usePolling(loadEvents, 60000);

  const rec = readLoaded(recordings.data, key);
  const sum = readLoaded(summary.data, key);
  const dayRes = readLoaded(days.data, camKey);
  const eventDayRes = readLoaded(eventDays.data, camKey);
  const mo = readLoaded(motion.data, key);
  const ev = readLoaded(events.data, key);

  const recordingList = rec.data;
  const summaryList = sum.data;
  const daysList = dayRes.data;
  const eventDaysList = eventDayRes.data;
  const motionList = mo.data;
  const eventList = ev.data;

  const reloadRecordings = recordings.reload;
  const reloadSummary = summary.reload;
  const reloadDays = days.reload;
  const reloadEventDays = eventDays.reload;
  const reloadMotion = motion.reload;
  const reloadEvents = events.reload;
  const reload = useCallback(() => {
    reloadRecordings();
    reloadSummary();
    reloadDays();
    reloadEventDays();
    reloadMotion();
    reloadEvents();
  }, [reloadRecordings, reloadSummary, reloadDays, reloadEventDays, reloadMotion, reloadEvents]);

  const recordingsSection: Section<Recording[]> = {
    data: recordingList,
    error: rec.error,
    loading: recordings.loading || (recordingList === undefined && !rec.error),
    reload: reloadRecordings,
  };
  const summarySection: Section<SummaryDay[]> = {
    data: summaryList,
    error: sum.error,
    loading: summary.loading || (summaryList === undefined && !sum.error),
    reload: reloadSummary,
  };
  const daysSection: Section<Record<string, boolean>> = {
    data: daysList,
    error: dayRes.error,
    loading: days.loading || (daysList === undefined && !dayRes.error),
    reload: reloadDays,
  };
  const motionSection: Section<MotionBin[]> = {
    data: motionList,
    error: mo.error,
    loading: motion.loading || (motionList === undefined && !mo.error),
    reload: reloadMotion,
  };
  const eventsSection: Section<Event[]> = {
    data: eventList,
    error: ev.error,
    loading: events.loading || (eventList === undefined && !ev.error),
    reload: reloadEvents,
  };

  return {
    from,
    before,
    timezone: tz,
    recordings: recordingsSection,
    summary: summaryList,
    summaryError: sum.error,
    summaryLoading: summarySection.loading,
    summaryReload: reloadSummary,
    days: daysList ?? EMPTY_DAYS,
    daysError: dayRes.error,
    daysLoading: daysSection.loading,
    daysReload: reloadDays,
    eventDays: eventDaysList ?? EMPTY_EVENT_DAYS,
    eventDaysError: eventDayRes.error,
    eventDaysReload: reloadEventDays,
    motion: motionList ?? EMPTY_MOTION,
    motionError: mo.error,
    motionLoading: motionSection.loading,
    motionReload: reloadMotion,
    events: eventList ?? EMPTY_EVENTS,
    eventsError: ev.error,
    eventsLoading: eventsSection.loading,
    eventsReload: reloadEvents,
    eventsTruncated: (eventList?.length ?? 0) >= PLAYBACK_EVENT_LIMIT,
    reload,
  };
}
