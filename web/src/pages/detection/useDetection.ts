// Data hooks for the Detection page: the settings read/save reload, the
// optional label list and the five-second serial activity poll.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiWithMeta } from "../../api";
import { usePolling } from "../../hooks/usePolling";
import { aggregateActivity, browserTimeZone, timezoneParam } from "./model";
import type {
  DetectionEvent,
  DetectionOverview,
  DetectionSettings,
  EventSummaryGroup,
  PeopleData,
} from "./types";

export const ACTIVITY_POLL_MS = 5000;
export const ACTIVITY_LIMIT = 24;
export const PEOPLE_POLL_MS = 5000;

// useDetectionSettings loads GET /api/aerie/settings and keeps the last answer
// if a reload fails. reload() returns the new settings, or undefined on error.
export function useDetectionSettings() {
  const [data, setData] = useState<DetectionSettings>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    setReloading(true);
    try {
      const next = await api<DetectionSettings>("/api/aerie/settings");
      if (alive.current) {
        setData(next);
        setError(undefined);
      }
      return next;
    } catch (e) {
      if (alive.current) setError((e as Error).message || "The settings could not be read.");
      return undefined;
    } finally {
      if (alive.current) {
        setLoading(false);
        setReloading(false);
      }
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reloading, reload };
}

// useLabelTypes reads GET /api/labels once. It is optional: a missing,
// unsupported or failing endpoint leaves just the built-in motion type.
export function useLabelTypes(): string[] {
  const [labels, setLabels] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    api<unknown>("/api/labels")
      .then((value) => {
        if (!alive || !Array.isArray(value)) return;
        const out: string[] = [];
        const seen = new Set<string>();
        for (const item of value) {
          if (typeof item !== "string") continue;
          const label = item.trim();
          if (!label || seen.has(label)) continue;
          seen.add(label);
          out.push(label);
        }
        setLabels(out);
      })
      .catch(() => {
        // Labels are optional; the built-in motion type is always shown.
      });
    return () => {
      alive = false;
    };
  }, []);
  return labels;
}

// useDetectionActivity polls the recent events page, the grouped summary and
// the overview every 5s, one load at a time, pausing while the tab is hidden.
// The events list is required; summary and overview are best effort and the
// page says when they are unavailable instead of inventing figures.
export function useDetectionActivity(every = ACTIVITY_POLL_MS) {
  const load = useCallback(async () => {
    const tz = timezoneParam(browserTimeZone());
    const [page, summary, overview] = await Promise.allSettled([
      apiWithMeta<DetectionEvent[]>(`/api/events?limit=${ACTIVITY_LIMIT}`),
      apiWithMeta<EventSummaryGroup[]>(`/api/events/summary?timezone=${encodeURIComponent(tz)}`),
      api<DetectionOverview>("/api/aerie/overview"),
    ]);
    if (page.status === "rejected") {
      const reason = page.reason;
      throw reason instanceof Error ? reason : new Error("Events could not be read.");
    }
    const events = Array.isArray(page.value.data) ? page.value.data : [];
    const rawTotal = page.value.headers?.get("X-Total-Count");
    const parsedTotal = rawTotal != null && rawTotal !== "" ? Number(rawTotal) : NaN;
    const total = Number.isFinite(parsedTotal) && parsedTotal >= 0 ? parsedTotal : events.length;
    const summaryOk = summary.status === "fulfilled" && Array.isArray(summary.value.data);
    const summaryList = summaryOk ? summary.value.data : [];
    const overviewData =
      overview.status === "fulfilled" && overview.value && typeof overview.value === "object"
        ? overview.value
        : null;
    return aggregateActivity({
      events,
      total,
      summary: summaryList,
      summaryOk,
      overview: overviewData,
      now: Date.now(),
    });
  }, []);

  const { data, error, loading, reloading, reload } = usePolling(load, every, {
    serial: true,
    pauseWhenHidden: true,
  });
  return { activity: data, error, loading, reloading, reload };
}

export type PeopleQuery = {
  data?: PeopleData;
  error?: string;
  loading: boolean;
  reloading: boolean;
  reload: () => void;
};

// usePeopleCounts polls GET /api/aerie/people every 5s while people counting
// is on and the tab is visible. When it is off nothing is requested and the
// page shows its disabled note instead of inventing counts.
export function usePeopleCounts(enabled: boolean, every = PEOPLE_POLL_MS): PeopleQuery {
  const load = useCallback(async () => {
    if (!enabled) return undefined;
    const data = await api<PeopleData>("/api/aerie/people");
    if (!data || typeof data !== "object") throw new Error("The people API did not answer.");
    return data;
  }, [enabled]);
  const { data, error, loading, reloading, reload } = usePolling<PeopleData | undefined>(
    load,
    enabled ? every : 0,
    { serial: true, pauseWhenHidden: true },
  );
  if (!enabled) {
    return { data: undefined, error: undefined, loading: false, reloading: false, reload };
  }
  return {
    data,
    error,
    loading: loading || (data === undefined && !error),
    reloading,
    reload,
  };
}
