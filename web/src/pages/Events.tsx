// Events: browse what was detected, filter by camera (or camera group), label,
// zone, sub-label, score range, clip/snapshot and time window, pick a day from
// the activity calendar, sort and page through every retained event, and open
// an event for its snapshot, seekable clip, metadata, downloads, link, delete
// and a jump into Playback. The filters, sort, page, view and open event live
// in the address bar, so a refresh or a shared link keeps the same view.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Alert, Button, Card, Empty, Flex, InputNumber, Segmented, Select, Space, Switch, Tooltip, Typography, theme } from "antd";
import {
  ArrowUpOutlined,
  LeftOutlined,
  ReloadOutlined,
  RightOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "../api";
import { count } from "../lib/format";
import { Timeline } from "../components/timeline";
import {
  binRange,
  dayBounds,
  eventOverlapsRange,
  type TimeRange,
  type TimelineEvent,
} from "../lib/timeline";
import {
  MAX_COLUMNS,
  MIN_COLUMNS,
  SORT_OPTIONS,
  clearFilters,
  eventIdFromHash,
  eventsHash,
  hasActiveFilters,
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
import { useEventList, type EventRow } from "./events/useEvents";
import { useEventsSocket } from "./events/useEventsSocket";
import { useEventOptions } from "./events/useEventOptions";
import { useMediaQuery } from "./events/useMediaQuery";
import { timeOf, uiFromConfig, type UiConfig } from "./events/format";
import EventFiltersBar from "./events/EventFiltersBar";
import EventTable from "./events/EventTable";
import EventCardList from "./events/EventCardList";
import EventGridView from "./events/EventGridView";
import SummaryView from "./events/SummaryView";
import EventDetailDrawer from "./events/EventDetailDrawer";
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

export default function Events() {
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
  const [newCount, setNewCount] = useState(0);
  const pushRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<string | undefined>(undefined);
  const baselineRef = useRef<{ query: string; top: number; seen: Set<string> } | null>(null);
  const wsReloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The display settings follow /api/config; failures keep browser defaults.
  useEffect(() => {
    let alive = true;
    api<unknown>("/api/config")
      .then((config) => {
        if (alive) setUi(uiFromConfig(config));
      })
      .catch(() => {});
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
    if (window.location.hash !== next) {
      if (shouldPush) window.history.pushState(null, "", next);
      else window.history.replaceState(null, "", next);
    }
  }, [filters, selectedId]);

  // Back/forward or a link to /events changes the hash under us.
  useEffect(() => {
    const onHash = () => {
      const hash = readHash();
      pushRef.current = false;
      setFilters(initialFiltersFromHash(hash));
      setSelectedId(eventIdFromHash(hash));
      setWindowSelection(null);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
    };
  }, []);

  const list = useEventList(filters, live);
  const { reload } = list;
  const { options, loadExtras } = useEventOptions(list.data, {
    eager: hasActiveFilters(filters) || !!selectedId,
  });

  const scheduleReload = useCallback(() => {
    if (wsReloadTimer.current !== undefined) return;
    wsReloadTimer.current = setTimeout(() => {
      wsReloadTimer.current = undefined;
      reload();
    }, 350);
  }, [reload]);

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

  // Spot events that appear at the top of the same query while live, so a
  // "new events" pill can tell the user and take them to them.
  useEffect(() => {
    if (!list.data || list.total === undefined) return;
    const ids = list.data.map((e) => e.id);
    const top = Math.max(...list.data.map((e) => e.start_time), -Infinity);
    const prev = baselineRef.current;
    if (!prev || prev.query !== list.query) {
      baselineRef.current = { query: list.query, top, seen: new Set(ids) };
      setNewCount(0);
      return;
    }
    if (!live) {
      baselineRef.current = { query: list.query, top, seen: new Set(ids) };
      setNewCount(0);
      return;
    }
    const fresh = list.data.filter((e) => !prev.seen.has(e.id) && e.start_time >= prev.top);
    for (const id of ids) prev.seen.add(id);
    if (fresh.length > 0) setNewCount((n) => n + fresh.length);
  }, [list.data, list.total, list.query, live]);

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

  // The timeline shows the day of the newest loaded event (or today when the
  // list is empty) with its own small day stepper in the card header.
  const derivedTimelineDay = useMemo(() => {
    const loaded = list.data;
    if (!loaded || loaded.length === 0) return dayjs().format("YYYY-MM-DD");
    let newest = loaded[0].start_time;
    for (const event of loaded) if (event.start_time > newest) newest = event.start_time;
    return dayjs.unix(newest).format("YYYY-MM-DD");
  }, [list.data]);
  const timelineDay = timelineDayOverride ?? derivedTimelineDay;
  const [timelineFrom, timelineBefore] = useMemo(() => dayBounds(timelineDay), [timelineDay]);

  // Changing filters gives the timeline back its derived day.
  useEffect(() => {
    setTimelineDayOverride(undefined);
  }, [list.query]);

  const timelineEvents = useMemo(() => {
    const loaded = list.data;
    if (!loaded) return [];
    return loaded.filter(
      (event) =>
        event.start_time < timelineBefore && (event.end_time == null || event.end_time > timelineFrom),
    );
  }, [list.data, timelineFrom, timelineBefore]);

  const windowed = useMemo(
    () =>
      windowSelection
        ? (list.data ?? []).filter((event) => eventOverlapsRange(event, windowSelection))
        : list.data,
    [list.data, windowSelection],
  );

  // The server has already filtered and sorted the page; this keeps mocked or
  // older answers honest and narrows the timeline selection.
  const sorted = useMemo(() => visibleEvents(windowed ?? [], filters), [windowed, filters]);
  const pageEvents = sorted;

  const fromList = selectedId ? list.data?.find((e) => e.id === selectedId) : undefined;
  const linkedEvent = linked && linked.id === selectedId ? linked.event : undefined;
  const activeEvent = fromList ?? linkedEvent;
  const detailError = selectedId && !activeEvent && linked?.id === selectedId ? linked.error : undefined;
  const detailLoading = !!selectedId && !activeEvent && !detailError;

  const selectedIndex = selectedId ? sorted.findIndex((e) => e.id === selectedId) : -1;
  const position = selectedIndex >= 0 ? { index: selectedIndex, total: sorted.length } : undefined;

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
  const clearSelection = useCallback(() => setWindowSelection(null), []);
  const clearAll = useCallback(() => {
    pushRef.current = true;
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
      const row = event.id ? list.data?.find((e) => e.id === event.id) : undefined;
      if (row) openEvent(row);
    },
    [list.data, openEvent],
  );

  const shiftTimelineDay = useCallback(
    (delta: number) => {
      setTimelineDayOverride(dayjs(timelineDay).add(delta, "day").format("YYYY-MM-DD"));
      setWindowSelection(null);
    },
    [timelineDay],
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
      } catch (x) {
        setActionError((x as Error).message);
      } finally {
        setDeletingId(undefined);
      }
    },
    [reload, selectedId],
  );

  const step = (delta: number) => {
    if (selectedIndex < 0) return;
    const next = sorted[selectedIndex + delta];
    if (!next) return;
    setActionError(undefined);
    pushRef.current = true;
    setSelectedId(next.id);
  };

  const acknowledgeNew = () => {
    if (list.data) {
      baselineRef.current = {
        query: list.query,
        top: Math.max(...list.data.map((e) => e.start_time), -Infinity),
        seen: new Set(list.data.map((e) => e.id)),
      };
    }
    setNewCount(0);
    listRef.current?.scrollIntoView?.({ block: "start" });
  };

  const manualReload = () => {
    acknowledgeNew();
    reload();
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
  const pageTotal = list.data?.length ?? 0;
  const summary = list.data
    ? sorted.length !== pageTotal
      ? `${sorted.length} of ${pageTotal} events`
      : count(windowSelection ? sorted.length : serverTotal ?? pageTotal, "event")
    : undefined;

  const emptyText = hasSelection ? (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={active ? "No events match the filters in the selected time window." : "No events in the selected time window."}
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
  const totalForPaging = windowSelection ? sorted.length : serverTotal ?? pageTotal;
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
              onClick={() => shiftTimelineDay(-1)}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
              {dayjs(timelineDay).format("ddd, MMM D, YYYY")}
            </Typography.Text>
            <Button
              size="small"
              type="text"
              icon={<RightOutlined />}
              aria-label="Next timeline day"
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
          ariaLabel="Events timeline"
          legendLabelMode="visual"
          activeEventId={selectedId}
          loading={!list.data && !list.error}
          emptyMessage={list.data ? "No events on this day." : undefined}
          onSelectRange={(range) => setWindowSelection(range)}
          onSeek={(time) => setWindowSelection(binRange(time, timelineFrom, timelineBefore))}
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
            description={list.error}
            action={
              <Button size="small" onClick={reload}>
                Try again
              </Button>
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
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < sorted.length - 1}
        ui={ui}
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
