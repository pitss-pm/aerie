// Events: browse what was detected, filter by camera (or camera group), label,
// zone, sub-label, score range, clip/snapshot and time window, pick a day from
// the activity calendar, sort and page through every retained event, and open
// an event for its snapshot, seekable clip, metadata, downloads, link, delete
// and a jump into Playback. The filters, sort, page, view and open event live
// in the address bar, so a refresh or a shared link keeps the same view.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Alert, Button, Card, Empty, Flex, InputNumber, Segmented, Select, Space, Switch, Tooltip, Typography, theme } from "antd";
import { useInRouterContext } from "react-router-dom";
import {
  ArrowUpOutlined,
  LeftOutlined,
  ReloadOutlined,
  RightOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { api, apiWithMeta } from "../api";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useRouteLocationKey } from "../hooks/useRouteLocationKey";
import { count } from "../lib/format";
import { Timeline } from "../components/timeline";
import {
  binRange,
  type TimeRange,
  type TimelineEvent,
} from "../lib/timeline";
import { resolveTimeConfig, type TimeConfig } from "../lib/review";
import {
  MAX_COLUMNS,
  MIN_COLUMNS,
  SORT_OPTIONS,
  clearFilters,
  eventIdFromHash,
  eventsHash,
  hasActiveFilters,
  buildEventsQuery,
  initialFiltersFromHash,
  parseSortValue,
  patchFilters,
  sortValue,
  storeView,
  visibleEvents,
  withoutChip,
  type EventFilters,
  type EventSort,
  type EventView,
  type FilterChip,
} from "./events/filters";
import { useEventList, useTimelineEvents, type EventRow } from "./events/useEvents";
import { useEventsSocket } from "./events/useEventsSocket";
import { useEventOptions } from "./events/useEventOptions";
import { useMediaQuery } from "./events/useMediaQuery";
import {
  addDays,
  dayBoundsFor,
  dayOf,
  dayTitle,
  playbackLink,
  timeOf,
  uiFromConfig,
  type UiConfig,
} from "./events/format";
import EventFiltersBar from "./events/EventFiltersBar";
import EventTable from "./events/EventTable";
import EventCardList from "./events/EventCardList";
import EventGridView from "./events/EventGridView";
import SummaryView from "./events/SummaryView";
import EventDetailDrawer from "./events/EventDetailDrawer";
import { selectedCalendarDay } from "./events/EventActivityCalendar";
import "./events/events.css";

const readHash = () => (typeof window === "undefined" ? "" : window.location.hash);

function EventsEmptyState() {
  const { token } = theme.useToken();
  return (
    <Empty
      data-testid="events-empty"
      image={
        <ThunderboltOutlined
          aria-hidden
          style={{ fontSize: 56, color: token.colorTextQuaternary, lineHeight: 1 }}
        />
      }
      description={
        <Flex vertical gap={6} align="center" style={{ maxWidth: 460, margin: "0 auto" }}>
          <Typography.Text strong style={{ fontSize: 16 }}>
            No events have been recorded yet
          </Typography.Text>
          <Typography.Text type="secondary">
            Events appear here when a camera records motion or a tracked object. Check that recording and
            detection are on, then come back to this page.
          </Typography.Text>
        </Flex>
      }
    >
      <Space wrap>
        <Button type="primary" icon={<VideoCameraOutlined />} href="#/settings">
          Open Settings
        </Button>
        <Button href="#/">Open Live</Button>
      </Space>
    </Empty>
  );
}

// Inside the app's HashRouter, follow the router's location so a Link to
// /events (for example re-clicking the active rail item) resets the view the
// same way Back/Forward and a reload do. Direct renders without a router fall
// back to raw hash events.
function RoutedEvents() {
  return <EventsPage locationKey={useRouteLocationKey()} />;
}

export default function Events() {
  return useInRouterContext() ? <RoutedEvents /> : <EventsPage />;
}

function EventsPage({ locationKey }: { locationKey?: string }) {
  useDocumentTitle("Events - Aerie");
  const narrow = useMediaQuery("(max-width: 767px)");
  const [filters, setFilters] = useState<EventFilters>(() => initialFiltersFromHash(readHash()));
  const [selectedId, setSelectedId] = useState<string | undefined>(() => eventIdFromHash(readHash()));
  const [live, setLive] = useState(true);
  const [actionError, setActionError] = useState<string>();
  const [deletingId, setDeletingId] = useState<string>();
  const [updatedAt, setUpdatedAt] = useState<Date>();
  const [linked, setLinked] = useState<{ id: string; event?: EventRow; error?: string }>();
  const [windowSelection, setWindowSelection] = useState<TimeRange | null>(null);
  const [timelineDayOverride, setTimelineDayOverride] = useState<string>();
  const [ui, setUi] = useState<UiConfig>({});
  const [configReady, setConfigReady] = useState(false);
  const [pendingPlayback, setPendingPlayback] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const [stepBusy, setStepBusy] = useState(false);
  const pushRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<string | undefined>(undefined);
  const selectionBaseRef = useRef<{ after?: number; before?: number } | null>(null);
  const locatingRef = useRef<string | undefined>(undefined);
  const baselineRef = useRef<{ query: string; top: number; seen: Set<string> } | null>(null);
  const wsReloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastHashRef = useRef<string>(readHash());

  // The display settings follow /api/config; failures keep browser defaults.
  useEffect(() => {
    let alive = true;
    api<unknown>("/api/config")
      .then((config) => {
        if (alive) setUi(uiFromConfig(config));
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setConfigReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Remember the chosen view and column count for the next visit.
  useEffect(() => {
    storeView(filters.view, filters.columns);
  }, [filters.view, filters.columns]);

  // Keep filters, sort, page, view, extra parameters and the open event in the
  // hash query. User actions push a history entry; normalizing or clamping
  // replaces the current one.
  useEffect(() => {
    const next = eventsHash(readHash(), filters, selectedId);
    const shouldPush = pushRef.current;
    pushRef.current = false;
    lastHashRef.current = next;
    if (window.location.hash !== next) {
      if (shouldPush) window.history.pushState(null, "", next);
      else window.history.replaceState(null, "", next);
    }
  }, [filters, selectedId]);

  // Back/forward, a link to /events, or re-clicking the active rail item
  // changes the URL under us. Router Link navigation does not fire
  // hashchange, so the router location key re-runs the same sync; the last
  // applied hash skips the duplicate event that follows the router update.
  useEffect(() => {
    const onHash = () => {
      const hash = readHash();
      if (hash === lastHashRef.current) return;
      lastHashRef.current = hash;
      pushRef.current = false;
      setFilters(initialFiltersFromHash(hash));
      setSelectedId(eventIdFromHash(hash));
      setWindowSelection(null);
      selectionBaseRef.current = null;
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
    };
  }, [locationKey]);

  const list = useEventList(filters, live);
  const { reload } = list;

  // The timeline shows the day of the newest loaded event (in the configured
  // zone), or the selected single day, or today; its own stepper overrides it.
  const todayDay = useMemo(() => dayOf(Date.now() / 1000, ui), [ui]);
  const derivedTimelineDay = useMemo(() => {
    const single = selectedCalendarDay(filters, ui);
    if (single) return single;
    const loaded = list.data;
    if (loaded && loaded.length > 0) {
      let newest = loaded[0].start_time;
      for (const event of loaded) if (event.start_time > newest) newest = event.start_time;
      return dayOf(newest, ui);
    }
    if (filters.after !== undefined) return dayOf(filters.after, ui);
    if (filters.before !== undefined) return dayOf(filters.before, ui);
    return todayDay;
  }, [filters, list.data, ui, todayDay]);
  const timelineDay = timelineDayOverride ?? derivedTimelineDay;
  const [timelineFrom, timelineBefore] = useMemo(() => {
    const bounds = dayBoundsFor(timelineDay, ui);
    return [bounds.after, bounds.before + 1] as [number, number];
  }, [timelineDay, ui]);
  // Wait until the first list settles (or a single day filter names the day)
  // so the timeline never fetches a placeholder day first.
  const timelineDayReady =
    !!timelineDayOverride || !!selectedCalendarDay(filters, ui) || list.data !== undefined || !!list.error;
  const timeline = useTimelineEvents(filters, timelineDay, ui, live, timelineDayReady);
  const { reload: reloadTimeline } = timeline;
  const timelineTimeConfig = useMemo<TimeConfig | undefined>(
    () => (ui.time_format || ui.timezone ? resolveTimeConfig(ui) : undefined),
    [ui],
  );
  const { options, loadExtras } = useEventOptions(list.data, {
    eager: hasActiveFilters(filters) || !!selectedId,
  });

  const scheduleReload = useCallback(() => {
    if (wsReloadTimer.current !== undefined) return;
    wsReloadTimer.current = setTimeout(() => {
      wsReloadTimer.current = undefined;
      reload();
      reloadTimeline();
    }, 350);
  }, [reload, reloadTimeline]);

  // Live updates arrive over the node's events socket; the 10 second poll and
  // focus refresh remain as fallbacks when the socket is down.
  useEventsSocket(live, scheduleReload);
  useEffect(
    () => () => {
      if (wsReloadTimer.current !== undefined) clearTimeout(wsReloadTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (list.data) setUpdatedAt(new Date());
  }, [list.data]);

  // Keep the URL page valid when the total shrinks, e.g. after deleting the
  // last event on the last page.
  const serverTotal = list.total;
  const pageCount = Math.max(1, Math.ceil((serverTotal ?? 0) / filters.size));
  useEffect(() => {
    if (serverTotal === undefined) return;
    if (filters.page > pageCount) {
      pushRef.current = false;
      setFilters((f) => (f.page > pageCount ? { ...f, page: pageCount } : f));
    }
  }, [serverTotal, pageCount, filters.page]);

  // Spot genuinely new events for the current filters while live. On page 1
  // with the default newest-first sort the page itself has them; on other
  // pages or sorts list.newest carries the newest events of the whole match.
  // Rows merely sliding between pages are older than the known newest event.
  useEffect(() => {
    if (!list.data || list.total === undefined) return;
    const ids = list.data.map((e) => e.id);
    const tracked = list.newest ?? list.data;
    const trackedIds = tracked.map((e) => e.id);
    const top = Math.max(
      ...list.data.map((e) => e.start_time),
      ...tracked.map((e) => e.start_time),
      -Infinity,
    );
    const prev = baselineRef.current;
    if (!prev || prev.query !== list.query) {
      baselineRef.current = { query: list.query, top, seen: new Set([...ids, ...trackedIds]) };
      setNewCount(0);
      return;
    }
    if (!live) {
      baselineRef.current = { query: list.query, top, seen: new Set([...ids, ...trackedIds]) };
      setNewCount(0);
      return;
    }
    const fresh = tracked.filter((e) => !prev.seen.has(e.id) && e.start_time >= prev.top);
    for (const id of ids) prev.seen.add(id);
    for (const id of trackedIds) prev.seen.add(id);
    if (fresh.length > 0) {
      prev.top = Math.max(prev.top, ...fresh.map((e) => e.start_time));
      setNewCount((n) => n + fresh.length);
    }
  }, [list.data, list.total, list.newest, list.query, live]);

  // A linked event that is not in the loaded list (filtered out, or on another
  // page) is fetched on its own.
  const inList = !!selectedId && !!list.data?.some((e) => e.id === selectedId);
  const settled = !list.loading;
  useEffect(() => {
    if (!selectedId) {
      setLinked((prev) => (prev === undefined ? prev : undefined));
      return;
    }
    if (inList) {
      setLinked((prev) => (prev?.id === selectedId ? undefined : prev));
      return;
    }
    if (!settled) return;
    if (linked?.id === selectedId) return;
    let here = true;
    setLinked({ id: selectedId });
    api<EventRow>(`/api/events/${encodeURIComponent(selectedId)}`)
      .then((event) => {
        if (here) setLinked({ id: selectedId, event });
      })
      .catch((e: Error) => {
        if (here) setLinked({ id: selectedId, error: e.message });
      });
    return () => {
      here = false;
    };
    // linked is read only to avoid asking twice for the same id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, inList, settled]);

  // Changing filters gives the timeline back its derived day.
  useEffect(() => {
    setTimelineDayOverride(undefined);
  }, [list.query]);

  const timelineEvents = timeline.data ?? [];

  // The server has already filtered and sorted the page; this keeps mocked or
  // older answers honest.
  const sorted = useMemo(() => visibleEvents(list.data ?? [], filters), [list.data, filters]);
  const pageEvents = sorted;

  const fromList = selectedId ? list.data?.find((e) => e.id === selectedId) : undefined;
  const linkedEvent = linked && linked.id === selectedId ? linked.event : undefined;
  const activeEvent = fromList ?? linkedEvent;
  const detailError = selectedId && !activeEvent && linked?.id === selectedId ? linked.error : undefined;
  const detailLoading = !!selectedId && !activeEvent && !detailError;

  // Page the list to a linked event that lives on another page so the drawer
  // can show its place in the whole filtered result and walk across pages.
  useEffect(() => {
    if (!selectedId || inList) {
      locatingRef.current = undefined;
      return;
    }
    if (!settled || !linkedEvent || locatingRef.current === selectedId) return;
    locatingRef.current = selectedId;
    const total = list.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / filters.size));
    if (pages <= 1) return;
    let alive = true;
    (async () => {
      for (let p = 1; p <= pages; p++) {
        if (p === filters.page) continue;
        try {
          const { data } = await apiWithMeta<EventRow[] | null>(buildEventsQuery({ ...filters, page: p }));
          if (!alive) return;
          const rows = Array.isArray(data) ? data : [];
          if (rows.some((e) => e.id === selectedId)) {
            setFilters((f) => (f.page === p ? f : { ...f, page: p }));
            return;
          }
        } catch {
          if (!alive) return;
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [selectedId, inList, settled, linkedEvent, list.total, filters]);

  const currentPage = Math.min(filters.page, pageCount);
  const pageStart = (currentPage - 1) * filters.size;
  const selectedIndex = selectedId ? sorted.findIndex((e) => e.id === selectedId) : -1;
  const totalEvents = list.total ?? pageStart + sorted.length;
  const globalIndex = selectedIndex >= 0 ? pageStart + selectedIndex : undefined;
  const position =
    globalIndex !== undefined && totalEvents > 0 ? { index: globalIndex, total: totalEvents } : undefined;
  const hasPrev = globalIndex !== undefined && globalIndex > 0;
  const hasNext = globalIndex !== undefined && globalIndex < totalEvents - 1;

  const focusRowById = useCallback((id: string) => {
    const root = listRef.current;
    if (!root) return;
    const rows = [...root.querySelectorAll<HTMLElement>("[data-event-id]")];
    const el = rows.find((r) => r.dataset.eventId === id);
    if (el) {
      el.focus();
      el.scrollIntoView?.({ block: "nearest" });
    }
  }, []);

  const patch = useCallback((p: Partial<EventFilters>) => {
    pushRef.current = true;
    setFilters((f) => patchFilters(f, p));
  }, []);
  // Timeline window selection narrows the server query with after/before and
  // remembers the earlier bounds so clearing the selection restores them.
  const applySelection = useCallback(
    (range: TimeRange) => {
      if (!(range.end > range.start)) return;
      if (!windowSelection) {
        selectionBaseRef.current = { after: filters.after, before: filters.before };
      }
      pushRef.current = true;
      setWindowSelection(range);
      setFilters((f) => patchFilters(f, { after: range.start, before: range.end }));
    },
    [windowSelection, filters.after, filters.before],
  );
  const clearSelection = useCallback(() => {
    const base = selectionBaseRef.current;
    selectionBaseRef.current = null;
    setWindowSelection(null);
    if (base) {
      pushRef.current = true;
      setFilters((f) => ({ ...f, after: base.after, before: base.before, page: 1 }));
    }
  }, []);
  // Any other change to the time bounds (chips, clear all, hash navigation)
  // ends the timeline selection.
  useEffect(() => {
    if (!windowSelection) return;
    if (filters.after !== windowSelection.start || filters.before !== windowSelection.end) {
      selectionBaseRef.current = null;
      setWindowSelection(null);
    }
  }, [filters.after, filters.before, windowSelection]);
  const clearAll = useCallback(() => {
    pushRef.current = true;
    selectionBaseRef.current = null;
    setFilters((f) => clearFilters(f));
    setWindowSelection(null);
  }, []);
  const removeChip = useCallback((chip: FilterChip) => {
    pushRef.current = true;
    setFilters((f) => withoutChip(f, chip));
  }, []);
  const changeSort = useCallback((sort: EventSort) => {
    pushRef.current = true;
    setFilters((f) => ({ ...f, sort, page: 1 }));
  }, []);
  const changePage = useCallback((nextPage: number, size: number) => {
    pushRef.current = true;
    setFilters((f) => ({ ...f, page: size === f.size ? nextPage : 1, size }));
  }, []);
  const changeView = useCallback((view: EventView) => {
    pushRef.current = true;
    setFilters((f) => ({ ...f, view }));
  }, []);
  const changeColumns = useCallback((columns: number | string | null) => {
    if (columns === null || columns === "") return;
    const n = Number(columns);
    if (!Number.isFinite(n)) return;
    const next = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Math.round(n)));
    pushRef.current = true;
    setFilters((f) => ({ ...f, columns: next }));
  }, []);

  const openEvent = useCallback(
    (e: EventRow) => {
      setActionError(undefined);
      if (e.id !== selectedId) pushRef.current = true;
      setSelectedId(e.id);
    },
    [selectedId],
  );
  const closeDrawer = useCallback(() => {
    const last = selectedId;
    if (last) {
      restoreFocusRef.current = last;
      pushRef.current = true;
    }
    setSelectedId(undefined);
    setActionError(undefined);
  }, [selectedId]);

  // After the drawer closes, put focus back on the event row it was opened from.
  useEffect(() => {
    if (selectedId || !restoreFocusRef.current) return;
    const id = restoreFocusRef.current;
    restoreFocusRef.current = undefined;
    const timer = setTimeout(() => focusRowById(id), 0);
    return () => clearTimeout(timer);
  }, [selectedId, focusRowById]);

  const activateTimelineEvent = useCallback(
    (event: TimelineEvent) => {
      if (!event.id) return;
      const row =
        list.data?.find((e) => e.id === event.id) ?? timeline.data?.find((e) => e.id === event.id);
      if (!row) {
        setSelectedId(event.id);
        return;
      }
      if (!list.data?.some((e) => e.id === row.id)) setLinked({ id: row.id, event: row });
      openEvent(row);
    },
    [list.data, timeline.data, openEvent],
  );

  const shiftTimelineDay = useCallback(
    (delta: number) => {
      const target = addDays(timelineDay, delta);
      if (delta > 0 && target > todayDay) return;
      setTimelineDayOverride(target);
      if (windowSelection) clearSelection();
    },
    [timelineDay, todayDay, windowSelection, clearSelection],
  );

  const removeEvent = useCallback(
    async (e: EventRow) => {
      setDeletingId(e.id);
      setActionError(undefined);
      try {
        await api(`/api/events/${encodeURIComponent(e.id)}`, { method: "DELETE" });
        if (selectedId === e.id) {
          pushRef.current = false;
          setSelectedId(undefined);
        }
        reload();
        reloadTimeline();
      } catch (x) {
        setActionError((x as Error).message);
      } finally {
        setDeletingId(undefined);
      }
    },
    [reload, reloadTimeline, selectedId],
  );

  // Stepping past a page edge loads the adjacent page and opens its edge event
  // so Prev/Next walks the whole filtered result, not just the visible page.
  const step = async (delta: number) => {
    if (selectedIndex < 0 || stepBusy) return;
    const nextIndex = selectedIndex + delta;
    if (nextIndex >= 0 && nextIndex < sorted.length) {
      const next = sorted[nextIndex];
      setActionError(undefined);
      pushRef.current = true;
      setSelectedId(next.id);
      return;
    }
    const nextPage = currentPage + delta;
    if (nextPage < 1 || nextPage > pageCount) return;
    setStepBusy(true);
    try {
      const nextFilters = { ...filters, page: nextPage };
      const { data } = await apiWithMeta<EventRow[] | null>(buildEventsQuery(nextFilters));
      const rows = visibleEvents(Array.isArray(data) ? data : [], nextFilters);
      const target = delta > 0 ? rows[0] : rows[rows.length - 1];
      if (!target) {
        reload();
        return;
      }
      setActionError(undefined);
      pushRef.current = true;
      setLinked({ id: target.id, event: target });
      setSelectedId(target.id);
      setFilters((f) => (f.page === nextPage ? f : { ...f, page: nextPage }));
    } catch (x) {
      setActionError((x as Error).message);
    } finally {
      setStepBusy(false);
    }
  };

  // The pill takes the user to the genuinely new events: page 1, newest first.
  const acknowledgeNew = () => {
    setNewCount(0);
    const needSort = filters.sort.field !== "time" || filters.sort.order !== "desc";
    const needPage = filters.page !== 1;
    if (needSort || needPage) {
      pushRef.current = true;
      setFilters((f) => ({
        ...f,
        page: 1,
        sort: needSort ? { field: "time", order: "desc" } : f.sort,
      }));
    } else if (list.data) {
      const tracked = list.newest ?? list.data;
      const seen = new Set(baselineRef.current?.seen ?? []);
      for (const e of list.data) seen.add(e.id);
      for (const e of tracked) seen.add(e.id);
      baselineRef.current = {
        query: list.query,
        top: Math.max(baselineRef.current?.top ?? -Infinity, ...tracked.map((e) => e.start_time)),
        seen,
      };
    }
    listRef.current?.scrollIntoView?.({ block: "start" });
  };

  const manualReload = () => {
    setNewCount(0);
    const tracked = list.newest ?? list.data ?? [];
    const seen = new Set(baselineRef.current?.seen ?? []);
    for (const e of tracked) seen.add(e.id);
    if (baselineRef.current) {
      baselineRef.current.seen = seen;
      baselineRef.current.top = Math.max(
        baselineRef.current.top,
        ...tracked.map((e) => e.start_time),
      );
    }
    reload();
    reloadTimeline();
  };

  const onSelectLabel = useCallback((label: string) => {
    pushRef.current = true;
    setFilters((f) => ({ ...patchFilters(f, { labels: [label] }), view: "table" }));
  }, []);

  const onListKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    if (selectedId) return;
    const t = ev.target as HTMLElement | null;
    if (
      t &&
      (t.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) ||
        t.closest(".ant-select, .ant-picker, .ant-segmented"))
    ) {
      return;
    }
    const inControl = t?.closest("button, a, [role='button']");
    if ((ev.key === "Enter" || ev.key === " ") && inControl) return;
    const root = listRef.current;
    if (!root) return;
    const currentId = (t?.closest("[data-event-id]") as HTMLElement | null)?.dataset.eventId;
    const currentIdx = currentId ? sorted.findIndex((e) => e.id === currentId) : -1;
    const go = (idx: number) => {
      const clamped = Math.max(0, Math.min(sorted.length - 1, idx));
      const e = sorted[clamped];
      if (e) focusRowById(e.id);
    };
    switch (ev.key) {
      case "ArrowDown":
        ev.preventDefault();
        if (sorted.length) go(currentIdx < 0 ? 0 : currentIdx + 1);
        break;
      case "ArrowUp":
        ev.preventDefault();
        if (sorted.length) go(currentIdx <= 0 ? 0 : currentIdx - 1);
        break;
      case "Home":
        ev.preventDefault();
        if (sorted.length) go(0);
        break;
      case "End":
        ev.preventDefault();
        if (sorted.length) go(sorted.length - 1);
        break;
      case "Enter":
        if (currentIdx >= 0) {
          ev.preventDefault();
          openEvent(sorted[currentIdx]);
        }
        break;
      case "PageDown":
        ev.preventDefault();
        if (typeof window.scrollBy === "function") {
          window.scrollBy({ top: Math.round((window.innerHeight || 800) * 0.8), behavior: "smooth" });
        }
        break;
      case "PageUp":
        ev.preventDefault();
        if (typeof window.scrollBy === "function") {
          window.scrollBy({ top: -Math.round((window.innerHeight || 800) * 0.8), behavior: "smooth" });
        }
        break;
    }
  };

  const active = hasActiveFilters(filters);
  const hasSelection = !!windowSelection && windowSelection.end > windowSelection.start;
  const activeBeyondSelection = hasSelection
    ? hasActiveFilters({ ...filters, after: undefined, before: undefined })
    : active;
  const pageTotal = list.data?.length ?? 0;
  const summary = list.data
    ? sorted.length !== pageTotal
      ? `${sorted.length} of ${pageTotal} events`
      : count(serverTotal ?? pageTotal, "event")
    : undefined;

  const emptyText = hasSelection ? (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={
        activeBeyondSelection
          ? "No events match the filters in the selected time window."
          : "No events in the selected time window."
      }
    >
      <Button size="small" onClick={clearSelection}>
        Show all events
      </Button>
    </Empty>
  ) : active ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No events match the filters.">
      <Button size="small" onClick={clearAll}>
        Clear all filters
      </Button>
    </Empty>
  ) : list.data && list.data.length > 0 && sorted.length === 0 ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No events on this page match the filters.">
      <Button size="small" onClick={clearAll}>
        Clear all filters
      </Button>
    </Empty>
  ) : list.data && pageTotal === 0 ? (
    <EventsEmptyState />
  ) : undefined;

  const showList = list.data !== undefined || !list.error;
  const totalForPaging = serverTotal ?? pageTotal;
  const rangeText =
    filters.after !== undefined || filters.before !== undefined
      ? `${filters.after !== undefined ? timeOf(filters.after, ui) : "…"} – ${filters.before !== undefined ? timeOf(filters.before, ui) : "…"}`
      : "";

  const listContent =
    !narrow && filters.view === "grid" ? (
      <EventGridView
        events={pageEvents}
        total={totalForPaging}
        loading={!list.data}
        filters={filters}
        ui={ui}
        deletingId={deletingId}
        emptyText={emptyText}
        onOpen={openEvent}
        onDelete={removeEvent}
        onPageChange={changePage}
      />
    ) : !narrow && filters.view === "summary" ? (
      <SummaryView
        events={pageEvents}
        total={totalForPaging}
        loading={!list.data}
        filters={filters}
        ui={ui}
        deletingId={deletingId}
        emptyText={emptyText}
        onOpen={openEvent}
        onDelete={removeEvent}
        onFilterLabel={onSelectLabel}
      />
    ) : narrow ? (
      <EventCardList
        events={pageEvents}
        total={totalForPaging}
        loading={!list.data}
        filters={filters}
        ui={ui}
        deletingId={deletingId}
        emptyText={emptyText}
        onOpen={openEvent}
        onDelete={removeEvent}
        onPageChange={changePage}
      />
    ) : (
      <EventTable
        events={pageEvents}
        total={totalForPaging}
        loading={!list.data}
        filters={filters}
        ui={ui}
        deletingId={deletingId}
        emptyText={emptyText}
        onOpen={openEvent}
        onDelete={removeEvent}
        onSortChange={changeSort}
        onPageChange={changePage}
      />
    );

  // A Playback jump requested before /api/config settles waits for the
  // configured zone and format, then opens the resolved link.
  useEffect(() => {
    if (!configReady || !pendingPlayback) return;
    setPendingPlayback(false);
    if (activeEvent) window.location.hash = playbackLink(activeEvent, ui);
  }, [configReady, pendingPlayback, activeEvent, ui]);

  return (
    <Flex vertical gap={16}>
      <EventFiltersBar
        filters={filters}
        options={options}
        ui={ui}
        onPatch={patch}
        onClear={clearAll}
        onRemoveChip={removeChip}
        onNeedOptions={loadExtras}
      />

      <Card
        size="small"
        title="Timeline"
        extra={
          <Space size={2} wrap align="center">
            <Button
              size="small"
              type="text"
              icon={<LeftOutlined />}
              aria-label="Previous timeline day"
              title="Previous timeline day"
              onClick={() => shiftTimelineDay(-1)}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
              {dayTitle(timelineDay, ui)}
            </Typography.Text>
            <Button
              size="small"
              type="text"
              icon={<RightOutlined />}
              aria-label="Next timeline day"
              title={timelineDay >= todayDay ? "No future days" : "Next timeline day"}
              disabled={timelineDay >= todayDay}
              onClick={() => shiftTimelineDay(1)}
            />
          </Space>
        }
      >
        <Timeline
          from={timelineFrom}
          before={timelineBefore}
          events={timelineEvents}
          selection={windowSelection}
          variant="events"
          compact
          timeConfig={timelineTimeConfig}
          ariaLabel="Events timeline"
          legendLabelMode="visual"
          activeEventId={selectedId}
          loading={timeline.loading}
          emptyMessage={
            timeline.error
              ? "The timeline events cannot be read."
              : timeline.data && timeline.data.length === 0
                ? "No events on this day."
                : undefined
          }
          onSelectRange={(range) => applySelection(range)}
          onSeek={(time) => applySelection(binRange(time, timelineFrom, timelineBefore))}
          onClearSelection={clearSelection}
          onEventActivate={activateTimelineEvent}
        />
      </Card>

      <Card size="small">
        <Flex justify="space-between" align="center" wrap gap={8} style={{ marginBottom: 12 }}>
          <Space wrap size={8} align="center">
            <Typography.Title level={4} style={{ margin: 0 }}>
              Events
            </Typography.Title>
            {summary && (
              <Typography.Text
                type="secondary"
                role="status"
                aria-live="polite"
                data-testid="events-summary"
              >
                <span data-testid="events-count">{summary}</span>
                {rangeText ? ` · ${rangeText}` : ""}
              </Typography.Text>
            )}
          </Space>
          <Space wrap size={8} align="center">
            {!narrow && (
              <Segmented
                aria-label="Events view"
                size="small"
                value={filters.view}
                onChange={(v) => changeView(v as EventView)}
                options={[
                  { label: "Table", value: "table" },
                  { label: "Grid", value: "grid" },
                  { label: "Summary", value: "summary" },
                ]}
              />
            )}
            {!narrow && filters.view === "grid" && (
              <Space size={4} align="center">
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Columns
                </Typography.Text>
                <InputNumber
                  aria-label="Grid columns"
                  size="small"
                  min={MIN_COLUMNS}
                  max={MAX_COLUMNS}
                  step={1}
                  value={filters.columns}
                  onChange={changeColumns}
                  style={{ width: 64 }}
                />
              </Space>
            )}
            {narrow && (
              <Select
                aria-label="Sort events"
                value={sortValue(filters.sort)}
                onChange={(v) => changeSort(parseSortValue(v))}
                options={SORT_OPTIONS}
                style={{ minWidth: 158 }}
              />
            )}
            {updatedAt && (
              <Typography.Text
                type="secondary"
                style={{ fontSize: 12, whiteSpace: "nowrap" }}
                aria-live="polite"
              >
                Updated {timeOf(updatedAt.getTime() / 1000, ui)}
              </Typography.Text>
            )}
            <Tooltip title="Live updates arrive over the event socket with a 10 second fallback; pauses when off">
              <Switch
                checkedChildren="Live"
                unCheckedChildren="Paused"
                checked={live}
                onChange={setLive}
                aria-label="Refresh every 10 seconds"
              />
            </Tooltip>
            <Tooltip title="Refresh events">
              <Button icon={<ReloadOutlined />} onClick={manualReload} aria-label="Refresh events" />
            </Tooltip>
          </Space>
        </Flex>

        {list.error && (
          <Alert
            type="error"
            showIcon
            title="The events cannot be read"
            description={
              <Flex vertical gap={8} align="flex-start" style={{ minWidth: 0 }}>
                <span>{list.error}</span>
                <Button size="small" onClick={() => { reload(); reloadTimeline(); }}>
                  Try again
                </Button>
              </Flex>
            }
            style={{ marginBottom: 12 }}
          />
        )}

        {actionError && !selectedId && (
          <Alert
            type="error"
            showIcon
            closable
            title="The event could not be deleted"
            description={actionError}
            onClose={() => setActionError(undefined)}
            style={{ marginBottom: 12 }}
          />
        )}

        {newCount > 0 && (
          <Flex justify="center" style={{ marginBottom: 12 }}>
            <div role="status" aria-live="polite">
              <Button
                type="primary"
                shape="round"
                icon={<ArrowUpOutlined />}
                onClick={acknowledgeNew}
                data-testid="new-events-pill"
              >
                {newCount} new event{newCount === 1 ? "" : "s"}
              </Button>
            </div>
          </Flex>
        )}

        {showList && (
          <div
            ref={listRef}
            role="region"
            aria-label="Events list"
            onKeyDown={onListKeyDown}
            tabIndex={-1}
          >
            {listContent}
          </div>
        )}
      </Card>

      <EventDetailDrawer
        open={!!selectedId}
        event={activeEvent}
        loading={detailLoading}
        error={detailError}
        position={position}
        hasPrev={hasPrev}
        hasNext={hasNext}
        ui={ui}
        configLoading={!configReady}
        onPendingPlayback={() => setPendingPlayback(true)}
        onPrev={() => step(-1)}
        onNext={() => step(1)}
        onClose={closeDrawer}
        onDelete={removeEvent}
        deleting={!!activeEvent && deletingId === activeEvent.id}
        actionError={actionError}
        onClearActionError={() => setActionError(undefined)}
      />
    </Flex>
  );
}
