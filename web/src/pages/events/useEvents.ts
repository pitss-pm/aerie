// Loads the events that match the filters, polling while live updates are on.
// A result is only handed out for the query it was loaded for, so changing a
// filter never shows the previous filter's rows.

import { useCallback } from "react";
import { api } from "../../api";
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

export function useEventList(filters: EventFilters, live: boolean) {
  const query = buildEventsQuery(filters);
  const load = useCallback(async () => ({ query, list: await api<EventRow[]>(query) }), [query]);
  const { data, error, loading, reload } = usePolling(load, live ? LIVE_REFRESH_MS : 0);
  const fresh = data && data.query === query ? data.list : undefined;
  return {
    data: fresh,
    error,
    loading: fresh === undefined && !error,
    reload,
    query,
    // Loading while older rows of the same query stay on screen.
    refreshing: loading && fresh !== undefined,
  };
}
