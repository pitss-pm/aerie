// Activity for the Events calendar: days with events and days with recordings,
// read from /api/events/summary and /api/recordings/summary when the calendar
// is opened (or the filters it follows change).

import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { timeZoneFor, type UiConfig } from "./format";
import type { EventFilters } from "./filters";

export type EventSummaryGroup = {
  camera: string;
  label: string;
  sub_label?: string | null;
  day: string;
  zones?: string[];
  count: number;
};

export type RecordingSummary = Record<string, boolean>;

export type CalendarDay = {
  day: string;
  events: number;
  recordings: boolean;
};

// aggregateCalendar combines the summary groups and recording days by day.
export function aggregateCalendar(
  groups: EventSummaryGroup[] | undefined | null,
  recordings: RecordingSummary | undefined | null,
): Record<string, CalendarDay> {
  const days: Record<string, CalendarDay> = {};
  const ensure = (day: string): CalendarDay => (days[day] ??= { day, events: 0, recordings: false });
  for (const g of groups ?? []) {
    if (!g || !g.day) continue;
    ensure(g.day).events += Number(g.count) || 0;
  }
  for (const [day, has] of Object.entries(recordings ?? {})) {
    if (has) ensure(day).recordings = true;
  }
  return days;
}

function queryParams(timezone: string, filters: Partial<Pick<EventFilters, "cameras" | "labels" | "zones" | "groups">>, withDateFilters: boolean) {
  const p = new URLSearchParams();
  p.set("timezone", timezone);
  if (filters.cameras && filters.cameras.length > 0) p.set("cameras", filters.cameras.join(","));
  if (withDateFilters) {
    if (filters.labels && filters.labels.length > 0) p.set("labels", filters.labels.join(","));
    if (filters.zones && filters.zones.length > 0) p.set("zones", filters.zones.join(","));
  }
  // Recording days follow the camera/group filter; label and zone filters only
  // narrow event counts.
  if (filters.groups && filters.groups.length > 0) p.set("groups", filters.groups.join(","));
  return p.toString();
}

export function summaryUrls(
  filters: Partial<Pick<EventFilters, "cameras" | "labels" | "zones" | "groups">>,
  ui: UiConfig = {},
): { events: string; recordings: string } {
  const tz = timeZoneFor(ui) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    events: "/api/events/summary?" + queryParams(tz, filters, true),
    recordings: "/api/recordings/summary?" + queryParams(tz, filters, false),
  };
}

export function useEventCalendar(
  enabled: boolean,
  filters: Partial<Pick<EventFilters, "cameras" | "labels" | "zones" | "groups">>,
  ui: UiConfig = {},
) {
  const [days, setDays] = useState<Record<string, CalendarDay>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState(0);
  const camerasKey = (filters.cameras ?? []).join(",");
  const labelsKey = (filters.labels ?? []).join(",");
  const zonesKey = (filters.zones ?? []).join(",");
  const groupsKey = (filters.groups ?? []).join(",");
  const tz = timeZoneFor(ui) ?? "browser";

  useEffect(() => {
    if (!enabled) return;
    let here = true;
    const urls = summaryUrls(
      {
        cameras: camerasKey ? camerasKey.split(",") : [],
        labels: labelsKey ? labelsKey.split(",") : [],
        zones: zonesKey ? zonesKey.split(",") : [],
        groups: groupsKey ? groupsKey.split(",") : [],
      },
      ui,
    );
    setLoading(true);
    setError(undefined);
    Promise.allSettled([api<EventSummaryGroup[]>(urls.events), api<RecordingSummary>(urls.recordings)]).then(
      ([events, recordings]) => {
        if (!here) return;
        setLoading(false);
        if (events.status === "rejected" && recordings.status === "rejected") {
          setError(events.reason instanceof Error ? events.reason.message : String(events.reason));
          return;
        }
        setDays(
          aggregateCalendar(
            events.status === "fulfilled" ? events.value : undefined,
            recordings.status === "fulfilled" ? recordings.value : undefined,
          ),
        );
      },
    );
    return () => {
      here = false;
    };
    // The keys above follow the selected values; ui and turn are the reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, camerasKey, labelsKey, zonesKey, groupsKey, tz, turn]);

  const reload = useCallback(() => setTurn((n) => n + 1), []);
  return { days, loading, error, reload };
}
