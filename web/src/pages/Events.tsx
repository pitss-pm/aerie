// Events: browse what was detected, filter by camera, label, zone, score and
// time range, sort and page through the list, and open an event for its
// snapshot, clip, metadata, downloads and delete. The filters, sort, page and
// open event live in the address bar, so a refresh or a shared link keeps the
// same view.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Empty, Flex, Select, Space, Switch, Tooltip, Typography } from "antd";
import { LeftOutlined, ReloadOutlined, RightOutlined } from "@ant-design/icons";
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
  EVENT_LIMIT,
  SORT_OPTIONS,
  clearFilters,
  filtersFromQuery,
  filtersToQuery,
  hashParam,
  hashQuery,
  hasActiveFilters,
  parseSortValue,
  patchFilters,
  sortValue,
  visibleEvents,
  withoutChip,
  type EventFilters,
  type EventSort,
  type FilterChip,
} from "./events/filters";
import { useEventList, type EventRow } from "./events/useEvents";
import { useEventOptions } from "./events/useEventOptions";
import { useMediaQuery } from "./events/useMediaQuery";
import { timeOf } from "./events/format";
import EventFiltersBar from "./events/EventFiltersBar";
import EventTable from "./events/EventTable";
import EventCardList from "./events/EventCardList";
import EventDetailDrawer from "./events/EventDetailDrawer";

const readHash = () => (typeof window === "undefined" ? "" : window.location.hash);

export default function Events() {
  const narrow = useMediaQuery("(max-width: 767px)");
  const [filters, setFilters] = useState<EventFilters>(() => filtersFromQuery(hashQuery(readHash())));
  const [selectedId, setSelectedId] = useState<string | undefined>(() => hashParam(readHash(), "event"));
  const [live, setLive] = useState(true);
  const [actionError, setActionError] = useState<string>();
  const [deletingId, setDeletingId] = useState<string>();
  const [updatedAt, setUpdatedAt] = useState<Date>();
  const [linked, setLinked] = useState<{ id: string; event?: EventRow; error?: string }>();
  const [windowSelection, setWindowSelection] = useState<TimeRange | null>(null);
  const [timelineDayOverride, setTimelineDayOverride] = useState<string>();

  // Keep filters, sort, page and the open event in the hash query.
  useEffect(() => {
    const query = filtersToQuery(filters);
    const parts = [query];
    if (selectedId) parts.push("event=" + encodeURIComponent(selectedId));
    const joined = parts.filter(Boolean).join("&");
    const next = "#/events" + (joined ? "?" + joined : "");
    if (window.location.hash !== next) {
      window.history.replaceState(null, "", next);
    }
  }, [filters, selectedId]);

  // Back/forward or a link to /events changes the hash under us.
  useEffect(() => {
    const onHash = () => {
      const hash = readHash();
      setFilters(filtersFromQuery(hashQuery(hash)));
      setSelectedId(hashParam(hash, "event"));
      setWindowSelection(null);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const list = useEventList(filters, live);
  const { reload } = list;
  const { options, loadExtras } = useEventOptions(list.data);

  useEffect(() => {
    if (list.data) setUpdatedAt(new Date());
  }, [list.data]);

  // A linked event that is not in the loaded list (filtered out, or older than
  // the fetched page) is fetched on its own.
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

  const sorted = useMemo(
    () => visibleEvents(windowed ?? [], { minScore: filters.minScore, subLabels: filters.subLabels, sort: filters.sort }),
    [windowed, filters.minScore, filters.subLabels, filters.sort],
  );

  const pageCount = Math.max(1, Math.ceil(sorted.length / filters.size));
  const page = Math.min(filters.page, pageCount);
  const pageEvents = useMemo(
    () => sorted.slice((page - 1) * filters.size, page * filters.size),
    [sorted, page, filters.size],
  );

  const fromList = selectedId ? list.data?.find((e) => e.id === selectedId) : undefined;
  const linkedEvent = linked && linked.id === selectedId ? linked.event : undefined;
  const activeEvent = fromList ?? linkedEvent;
  const detailError = selectedId && !activeEvent && linked?.id === selectedId ? linked.error : undefined;
  const detailLoading = !!selectedId && !activeEvent && !detailError;

  const selectedIndex = selectedId ? sorted.findIndex((e) => e.id === selectedId) : -1;
  const position = selectedIndex >= 0 ? { index: selectedIndex, total: sorted.length } : undefined;

  const patch = useCallback((p: Partial<EventFilters>) => setFilters((f) => patchFilters(f, p)), []);
  const clearSelection = useCallback(() => setWindowSelection(null), []);
  const clearAll = useCallback(() => {
    setFilters((f) => clearFilters(f));
    setWindowSelection(null);
  }, []);
  const removeChip = useCallback((chip: FilterChip) => setFilters((f) => withoutChip(f, chip)), []);
  const changeSort = useCallback((sort: EventSort) => setFilters((f) => ({ ...f, sort, page: 1 })), []);
  const changePage = useCallback(
    (nextPage: number, size: number) => setFilters((f) => ({ ...f, page: size === f.size ? nextPage : 1, size })),
    [],
  );

  const openEvent = useCallback((e: EventRow) => {
    setActionError(undefined);
    setSelectedId(e.id);
  }, []);
  const closeDrawer = useCallback(() => {
    setSelectedId(undefined);
    setActionError(undefined);
  }, []);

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
        setSelectedId((cur) => (cur === e.id ? undefined : cur));
        reload();
      } catch (x) {
        setActionError((x as Error).message);
      } finally {
        setDeletingId(undefined);
      }
    },
    [reload],
  );

  const confirmDelete = (e: EventRow) => {
    if (!window.confirm("Delete this event? The recordings stay.")) return;
    void removeEvent(e);
  };

  const step = (delta: number) => {
    if (selectedIndex < 0) return;
    const next = sorted[selectedIndex + delta];
    if (!next) return;
    setActionError(undefined);
    setSelectedId(next.id);
    const nextPage = Math.floor((selectedIndex + delta) / filters.size) + 1;
    if (nextPage !== page) setFilters((f) => ({ ...f, page: nextPage }));
  };

  const active = hasActiveFilters(filters);
  const hasSelection = !!windowSelection && windowSelection.end > windowSelection.start;
  const summary = list.data
    ? list.data.length !== sorted.length
      ? `${sorted.length} of ${list.data.length} events`
      : count(sorted.length, "event") + (list.data.length >= EVENT_LIMIT ? " (the newest 100)" : "")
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
  ) : undefined;

  const showList = list.data !== undefined || !list.error;

  return (
    <Flex vertical gap={16}>
      <EventFiltersBar
        filters={filters}
        options={options}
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
            {summary && <Typography.Text type="secondary">{summary}</Typography.Text>}
          </Space>
          <Space wrap size={8} align="center">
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
              <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                Updated {timeOf(updatedAt.getTime() / 1000)}
              </Typography.Text>
            )}
            <Tooltip title="Refresh every 10 seconds while on">
              <Switch
                checkedChildren="Live"
                unCheckedChildren="Paused"
                checked={live}
                onChange={setLive}
                aria-label="Refresh every 10 seconds"
              />
            </Tooltip>
            <Tooltip title="Refresh events">
              <Button icon={<ReloadOutlined />} onClick={reload} aria-label="Refresh events" />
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

        {showList &&
          (narrow ? (
            <EventCardList
              events={pageEvents}
              total={sorted.length}
              loading={!list.data}
              filters={filters}
              deletingId={deletingId}
              emptyText={emptyText}
              onOpen={openEvent}
              onDelete={confirmDelete}
              onPageChange={changePage}
            />
          ) : (
            <EventTable
              events={pageEvents}
              total={sorted.length}
              loading={!list.data}
              filters={filters}
              deletingId={deletingId}
              emptyText={emptyText}
              onOpen={openEvent}
              onDelete={confirmDelete}
              onSortChange={changeSort}
              onPageChange={changePage}
            />
          ))}
      </Card>

      <EventDetailDrawer
        open={!!selectedId}
        event={activeEvent}
        loading={detailLoading}
        error={detailError}
        position={position}
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < sorted.length - 1}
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
