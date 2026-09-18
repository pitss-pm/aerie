// Loads one page of events that match the filters from the server, polling
// while live updates are on. The server puts the size of the whole match in
// X-Total-Count, so paging can reach every retained event. A result is only
// handed out for the query it was loaded for, so changing a filter never shows
// the previous filter's rows.

import { useCallback, useEffect } from "react";
import { apiWithMeta } from "../../api";
import type { Event } from "../../types";
import { usePolling } from "../../hooks/usePolling";
import { buildEventsQuery, type EventFilters } from "./filters";

// EventRow is the API event plus the few extra fields the API sends today.
export type EventRow = Event & {
  false_positive?: boolean;
  area?: number;
  region?: [number, number, number, number];
};

// The interval at which the list refreshes while live updates are on.
export const LIVE_REFRESH_MS = 10_000;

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

export function useEventList(filters: EventFilters, live: boolean) {
  const query = buildEventsQuery(filters);
  const offset = Math.max(0, (filters.page - 1) * filters.size);
  const load = useCallback(async () => {
    const { data, headers } = await apiWithMeta<EventRow[] | null>(query);
    const list = Array.isArray(data) ? data : [];
    return { query, offset, list, total: totalFromHeader(headers, offset, list.length) };
  }, [query, offset]);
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
    error,
    loading: fresh === undefined && !error,
    reload,
    query,
    // Loading while older rows of the same query stay on screen.
    refreshing: loading && fresh !== undefined,
  };
}
