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
function ofKey<T>(loaded: { key: string; list: T } | undefined, key: string): T | undefined {
  return loaded && loaded.key === key ? loaded.list : undefined;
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

  const loadRecordings = useCallback(async () => {
    if (!camera) return { key, list: EMPTY_RECORDINGS };
    const list = await api<Recording[]>(
      `/api/${encodeURIComponent(camera)}/recordings?after=${from}&before=${before}`,
    );
    return { key, list };
  }, [camera, key, from, before]);
  const recordings = usePolling(loadRecordings, 30000);

  const loadSummary = useCallback(async () => {
    if (!camera) return { key, list: [] as SummaryDay[] };
    const list = await api<SummaryDay[]>(
      `/api/${encodeURIComponent(camera)}/recordings/summary?timezone=${encodeURIComponent(tz)}`,
    );
    return { key, list };
  }, [camera, key, tz]);
  const summary = usePolling(loadSummary, 60000);

  const loadDays = useCallback(async () => {
    if (!camera) return { key: camKey, list: EMPTY_DAYS };
    const list = await api<Record<string, boolean>>(
      `/api/recordings/summary?timezone=${encodeURIComponent(tz)}&cameras=${encodeURIComponent(camera)}`,
    );
    return { key: camKey, list };
  }, [camera, camKey, tz]);
  const days = usePolling(loadDays, 60000);

  const loadEventDays = useCallback(async () => {
    if (!camera) return { key: camKey, list: EMPTY_EVENT_DAYS };
    const groups = await api<EventSummaryGroup[]>(
      `/api/events/summary?timezone=${encodeURIComponent(tz)}`,
    );
    return { key: camKey, list: eventDaysFromSummary(groups, camera) };
  }, [camera, camKey, tz]);
  const eventDays = usePolling(loadEventDays, 60000);

  const loadMotion = useCallback(async () => {
    if (!camera) return { key, list: EMPTY_MOTION };
    const list = await api<MotionBin[]>(
      `/api/review/activity/motion?cameras=${encodeURIComponent(camera)}&after=${from}&before=${before}&scale=300`,
    );
    return { key, list };
  }, [camera, key, from, before]);
  const motion = usePolling(loadMotion, 60000);

  const loadEvents = useCallback(async () => {
    if (!camera) return { key, list: EMPTY_EVENTS };
    const list = await api<Event[]>(
      `/api/events?cameras=${encodeURIComponent(camera)}&after=${from}&before=${before}&limit=${PLAYBACK_EVENT_LIMIT}`,
    );
    return { key, list };
  }, [camera, key, from, before]);
  const events = usePolling(loadEvents, 60000);

  const recordingList = ofKey(recordings.data, key);
  const summaryList = ofKey(summary.data, key);
  const daysList = ofKey(days.data, camKey);
  const eventDaysList = ofKey(eventDays.data, camKey);
  const motionList = ofKey(motion.data, key);
  const eventList = ofKey(events.data, key);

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
    error: recordings.error,
    loading: recordings.loading || (recordingList === undefined && !recordings.error),
    reload: reloadRecordings,
  };
  const summarySection: Section<SummaryDay[]> = {
    data: summaryList,
    error: summary.error,
    loading: summary.loading || (summaryList === undefined && !summary.error),
    reload: reloadSummary,
  };
  const daysSection: Section<Record<string, boolean>> = {
    data: daysList,
    error: days.error,
    loading: days.loading || (daysList === undefined && !days.error),
    reload: reloadDays,
  };
  const motionSection: Section<MotionBin[]> = {
    data: motionList,
    error: motion.error,
    loading: motion.loading || (motionList === undefined && !motion.error),
    reload: reloadMotion,
  };
  const eventsSection: Section<Event[]> = {
    data: eventList,
    error: events.error,
    loading: events.loading || (eventList === undefined && !events.error),
    reload: reloadEvents,
  };

  return {
    from,
    before,
    timezone: tz,
    recordings: recordingsSection,
    summary: summaryList,
    summaryError: summary.error,
    summaryLoading: summarySection.loading,
    summaryReload: reloadSummary,
    days: daysList ?? EMPTY_DAYS,
    daysError: days.error,
    daysLoading: daysSection.loading,
    daysReload: reloadDays,
    eventDays: eventDaysList ?? EMPTY_EVENT_DAYS,
    eventDaysError: eventDays.error,
    eventDaysReload: reloadEventDays,
    motion: motionList ?? EMPTY_MOTION,
    motionError: motion.error,
    motionLoading: motionSection.loading,
    motionReload: reloadMotion,
    events: eventList ?? EMPTY_EVENTS,
    eventsError: events.error,
    eventsLoading: eventsSection.loading,
    eventsReload: reloadEvents,
    eventsTruncated: (eventList?.length ?? 0) >= PLAYBACK_EVENT_LIMIT,
    reload,
  };
}
