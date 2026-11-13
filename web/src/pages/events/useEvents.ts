// Loads the Events pages and the whole day shown on the timeline. The server
// puts the size of the whole match in X-Total-Count, so paging can reach every
// retained event. A result is only handed out for the query it was loaded for,
// so changing a filter never shows the previous filter's rows.

import { useCallback, useEffect } from "react";
import { apiWithMeta } from "../../api";
import type { Event } from "../../types";
import { usePolling } from "../../hooks/usePolling";
import { DEFAULT_SORT, buildEventsQuery, type EventFilters } from "./filters";
import { dayBoundsFor, type UiConfig } from "./format";

// EventRow is the API event plus the few extra fields the API sends today.
export type EventRow = Event & {
  false_positive?: boolean;
  area?: number;
  region?: [number, number, number, number];
};

// The interval at which the list refreshes while live updates are on.
export const LIVE_REFRESH_MS = 10_000;

// How many events the timeline asks for per page while it reads a whole day.
export const TIMELINE_FETCH_LIMIT = 100;

// How many newest events are read to spot genuinely new arrivals on any page.
export const NEWEST_PROBE_LIMIT = 100;

// totalFromHeader reads X-Total-Count, falling back to what was fetched when
// a mock or an older server does not send it.
export function totalFromHeader(headers: Headers | undefined, offset: number, received: number): number {
  const raw = headers?.get?.("X-Total-Count");
  if (raw !== null && raw !== undefined && raw.trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return offset + received;
}

// fetchAllEvents reads every page of a query, up to the server's reported
// total. The base query already carries its limit and no offset.
export async function fetchAllEvents(baseQuery: string, limit: number): Promise<EventRow[]> {
  const out: EventRow[] = [];
  for (let page = 0; page < 100; page++) {
    const url = out.length > 0 ? `${baseQuery}&offset=${out.length}` : baseQuery;
    const { data, headers } = await apiWithMeta<EventRow[] | null>(url);
    const rows = Array.isArray(data) ? data : [];
    out.push(...rows);
    const total = totalFromHeader(headers, out.length - rows.length, rows.length);
    if (rows.length === 0 || rows.length < limit || out.length >= total) break;
  }
  return out;
}

export function useEventList(filters: EventFilters, live: boolean) {
  const query = buildEventsQuery(filters);
  const offset = Math.max(0, (filters.page - 1) * filters.size);
  // On a later page or a non-time sort the current page cannot tell which
  // events are genuinely new; read the newest events of the same filters too.
  const needsProbe = offset > 0 || filters.sort.field !== "time" || filters.sort.order !== "desc";
  const probeQuery = buildEventsQuery(
    { ...filters, sort: { ...DEFAULT_SORT }, page: 1 },
    { limit: NEWEST_PROBE_LIMIT, offset: 0 },
  );
  const load = useCallback(async () => {
    let newest: EventRow[] | undefined;
    if (needsProbe) {
      // Ask for the newest reference first so the page request stays the last
      // event request issued for this load.
      try {
        const { data: top } = await apiWithMeta<EventRow[] | null>(probeQuery);
        newest = Array.isArray(top) ? top : [];
      } catch {
        newest = undefined;
      }
    }
    const { data, headers } = await apiWithMeta<EventRow[] | null>(query);
    const list = Array.isArray(data) ? data : [];
    return { query, offset, list, total: totalFromHeader(headers, offset, list.length), newest: newest ?? list };
  }, [query, offset, needsProbe, probeQuery]);
  const { data, error, loading, reload } = usePolling(load, live ? LIVE_REFRESH_MS : 0);

  // Coming back to the tab refreshes right away while live is on; polling
  // already pauses while the tab is hidden.
  useEffect(() => {
    if (!live || typeof window === "undefined") return;
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [live, reload]);

  const fresh = data && data.query === query ? data : undefined;
  return {
    data: fresh?.list,
    total: fresh?.total,
    newest: fresh?.newest,
    error,
    loading: fresh === undefined && !error,
    reload,
    query,
    // Loading while older rows of the same query stay on screen.
    refreshing: loading && fresh !== undefined,
  };
}

// buildTimelineDayQuery asks for every event that starts on `day` in the
// configured zone, keeping the non-date filters and ignoring the table page,
// sort and time-window bounds.
export function buildTimelineDayQuery(filters: EventFilters, day: string, ui: UiConfig = {}): string {
  const bounds = dayBoundsFor(day, ui);
  return buildEventsQuery({
    ...filters,
    after: bounds.after,
    before: bounds.before,
    sort: { ...DEFAULT_SORT },
    page: 1,
    size: TIMELINE_FETCH_LIMIT,
  });
}

export function useTimelineEvents(
  filters: EventFilters,
  day: string,
  ui: UiConfig,
  live: boolean,
  enabled = true,
) {
  const query = enabled ? buildTimelineDayQuery(filters, day, ui) : "";
  const load = useCallback(async () => {
    if (!enabled) return { query: "", events: [] as EventRow[] };
    const events = await fetchAllEvents(query, TIMELINE_FETCH_LIMIT);
    return { query, events };
  }, [query, enabled]);
  const { data, error, reload } = usePolling(load, live ? LIVE_REFRESH_MS : 0);
  const fresh = data && data.query === query ? data : undefined;
  return {
    data: fresh?.events,
    error,
    loading: enabled ? fresh === undefined && !error : true,
    reload,
    query,
  };
}
