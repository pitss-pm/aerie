// usePlaybackDay loads one camera's data for one day of Playback: its
// recordings, the per-hour summary, the days that have recordings (for the
// calendar dots), the motion bins and the events of the day.

import { useCallback } from "react";
import { api } from "../api";
import type { Event } from "../types";
import { usePolling } from "./usePolling";
import { dayBounds, type MotionBin, type Recording, type SummaryDay } from "../lib/playback";

const EMPTY_RECORDINGS: Recording[] = [];
const EMPTY_DAYS: Record<string, boolean> = {};
const EMPTY_MOTION: MotionBin[] = [];
const EMPTY_EVENTS: Event[] = [];

// ofKey hides data loaded for another camera or day, which usePolling keeps
// while it reloads, so a day change never shows the previous day's data.
function ofKey<T>(loaded: { key: string; list: T } | undefined, key: string): T | undefined {
  return loaded && loaded.key === key ? loaded.list : undefined;
}

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function usePlaybackDay(camera: string | undefined, day: string) {
  const [from, before] = dayBounds(day);
  const key = `${camera ?? ""}|${day}`;
  const tz = timezone();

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
    if (!camera) return EMPTY_DAYS;
    return api<Record<string, boolean>>(
      `/api/recordings/summary?timezone=${encodeURIComponent(tz)}&cameras=${encodeURIComponent(camera)}`,
    );
  }, [camera, tz]);
  const days = usePolling(loadDays, 60000);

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
      `/api/events?cameras=${encodeURIComponent(camera)}&after=${from}&before=${before}&limit=100`,
    );
    return { key, list };
  }, [camera, key, from, before]);
  const events = usePolling(loadEvents, 60000);

  const recordingList = ofKey(recordings.data, key);
  const summaryList = ofKey(summary.data, key);
  const motionList = ofKey(motion.data, key);
  const eventList = ofKey(events.data, key);

  const reloadRecordings = recordings.reload;
  const reloadSummary = summary.reload;
  const reloadDays = days.reload;
  const reloadMotion = motion.reload;
  const reloadEvents = events.reload;
  const reload = useCallback(() => {
    reloadRecordings();
    reloadSummary();
    reloadDays();
    reloadMotion();
    reloadEvents();
  }, [reloadRecordings, reloadSummary, reloadDays, reloadMotion, reloadEvents]);

  return {
    from,
    before,
    recordings: {
      data: recordingList,
      error: recordings.error,
      loading: recordings.loading || (recordingList === undefined && !recordings.error),
      reload: reloadRecordings,
    },
    summary: summaryList,
    summaryError: summary.error,
    days: days.data ?? EMPTY_DAYS,
    motion: motionList ?? EMPTY_MOTION,
    events: eventList ?? EMPTY_EVENTS,
    reload,
  };
}
