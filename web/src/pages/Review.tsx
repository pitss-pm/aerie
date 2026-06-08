// Review shows a day of activity: day navigation and filters, a 24 hour
// timeline of motion bins and event markers with hover, drag selection and
// keyboard control, and the events of the day grouped by hour as cards or a
// compact list. Each event opens a drawer with its snapshot, clip, downloads,
// previous/next navigation and a delete button.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Flex,
  Grid,
  Input,
  Row,
  Segmented,
  Select,
  Skeleton,
  Space,
  Tag,
  theme,
  Tooltip,
  Typography,
} from "antd";
import {
  AppstoreOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  FilterOutlined,
  LeftOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
  UnorderedListOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "../api";
import type { Camera, Event } from "../types";
import { clock, count } from "../lib/format";
import { usePolling } from "../hooks/usePolling";
import { useReviewDay } from "../hooks/useReviewDay";
import {
  countActiveFilters,
  filterEvents,
  formatDuration,
  groupEventsByHour,
  hourMinute,
  overlapsSelection,
  percent,
  clockTime,
} from "../lib/review";
import type { ReviewFilters, TimeSelection } from "../lib/review";
import ReviewTimeline from "../components/review/ReviewTimeline";
import EventDetailDrawer from "../components/review/EventDetailDrawer";
import "../components/review/review.css";

const DAY = "YYYY-MM-DD";
const VIEW_KEY = "aerie-review-view";

function mergeSorted(prev: string[], add: string[]): string[] {
  const next = [...new Set([...prev, ...add])].sort();
  return next.length === prev.length && next.every((v, i) => v === prev[i]) ? prev : next;
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function loadView(): "cards" | "list" {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "cards";
  } catch {
    return "cards";
  }
}

// EventThumb is the small picture of an event, with a camera icon when the
// node kept none or the picture cannot be loaded.
function EventThumb({ event, compact = false }: { event: Event; compact?: boolean }) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  if (!event.has_snapshot || failed) {
    return (
      <div
        style={
          compact
            ? {
                width: 96,
                height: 54,
                flex: "0 0 auto",
                display: "grid",
                placeItems: "center",
                background: token.colorFillQuaternary,
                color: token.colorTextQuaternary,
                borderRadius: token.borderRadius,
              }
            : {
                aspectRatio: "16/9",
                display: "grid",
                placeItems: "center",
                background: token.colorFillQuaternary,
                color: token.colorTextQuaternary,
              }
        }
      >
        <VideoCameraOutlined style={{ fontSize: compact ? 18 : 28 }} aria-label="No picture" />
      </div>
    );
  }
  return (
    <img
      src={`/api/events/${event.id}/thumbnail.jpg`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      style={
        compact
          ? { width: 96, height: 54, flex: "0 0 auto", objectFit: "cover", display: "block", borderRadius: token.borderRadius }
          : { width: "100%", aspectRatio: "16/9", objectFit: "cover", display: "block" }
      }
    />
  );
}

function zonesOf(event: Event): string[] {
  return event.entered_zones.length ? event.entered_zones : event.zones;
}

function EventCardBody({ event }: { event: Event }) {
  const { token } = theme.useToken();
  const zones = zonesOf(event);
  return (
    <Flex vertical gap={6}>
      <Flex justify="space-between" gap={8} align="center">
        <Typography.Text strong ellipsis>
          {event.camera}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
          {clockTime(event.start_time)}
        </Typography.Text>
      </Flex>
      <Space size={4} wrap>
        <Tag style={{ marginInlineEnd: 0 }}>{event.sub_label ? `${event.label} · ${event.sub_label}` : event.label}</Tag>
        {event.stationary && (
          <Tag color="gold" style={{ marginInlineEnd: 0 }}>
            stationary
          </Tag>
        )}
        {event.end_time ? (
          <Tag style={{ marginInlineEnd: 0 }}>Ended</Tag>
        ) : (
          <Tag color="green" style={{ marginInlineEnd: 0 }}>
            Ongoing
          </Tag>
        )}
      </Space>
      {zones.length > 0 && (
        <Space size={4} wrap>
          {zones.slice(0, 2).map((z) => (
            <Tag key={z} style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {z}
            </Tag>
          ))}
          {zones.length > 2 && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              +{zones.length - 2}
            </Typography.Text>
          )}
        </Space>
      )}
      <Flex justify="space-between" style={{ fontSize: 12, color: token.colorTextSecondary }}>
        <span>{event.end_time ? formatDuration(event.end_time - event.start_time) : "ongoing"}</span>
        <span>score {percent(event.top_score)}</span>
      </Flex>
    </Flex>
  );
}

function EventCard({
  event,
  active,
  compact,
  onOpen,
}: {
  event: Event;
  active: boolean;
  compact: boolean;
  onOpen: (event: Event) => void;
}) {
  const open = () => onOpen(event);
  const onKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      open();
    }
  };
  return (
    <div id={`review-event-${event.id}`} className="review-event-card" data-active={active ? "true" : "false"}>
      <Card
        size="small"
        hoverable
        style={{ height: "100%" }}
        styles={{ body: { padding: compact ? 8 : 10 } }}
        cover={compact ? undefined : <EventThumb event={event} />}
        role="button"
        tabIndex={0}
        aria-label={`${event.label} on ${event.camera} at ${clock(event.start_time)}`}
        onClick={open}
        onKeyDown={onKeyDown}
      >
        {compact ? (
          <Flex gap={10} align="center">
            <EventThumb event={event} compact />
            <div style={{ flex: 1, minWidth: 0 }}>
              <EventCardBody event={event} />
            </div>
          </Flex>
        ) : (
          <EventCardBody event={event} />
        )}
      </Card>
    </div>
  );
}

export default function Review() {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const narrow = !screens.sm;
  const today = dayjs().format(DAY);

  const [day, setDay] = useState(today);
  const [cameras, setCameras] = useState<string[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [zones, setZones] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<TimeSelection>();
  const [view, setView] = useState<"cards" | "list">(loadView);
  const [selected, setSelected] = useState<Event>();
  const [activeEventId, setActiveEventId] = useState<string>();
  const [pendingScrollId, setPendingScrollId] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string>();

  const loadCameras = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const cameraList = usePolling(loadCameras, 15000);

  // Labels from the configuration are merged with labels seen in events.
  // A failure here is quiet: events still bring their own labels.
  const loadLabels = useCallback(() => api<string[]>("/api/labels"), []);
  const labelsApi = usePolling(loadLabels, 60000);

  // The summary only says which days have recordings, for the dots in the picker.
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const cams = cameras.join(",");
  const loadDays = useCallback(
    () =>
      api<Record<string, boolean>>(
        "/api/recordings/summary?timezone=" + encodeURIComponent(timezone) + (cams ? "&cameras=" + encodeURIComponent(cams) : ""),
      ),
    [timezone, cams],
  );
  const recorded = usePolling(loadDays, 60000);

  const { from, before, events, motion } = useReviewDay(day, cameras, labels, zones);

  // Labels, zones and cameras seen so far; keeping them means a chosen value
  // stays in the list when filtering hides its events.
  const [knownLabels, setKnownLabels] = useState<string[]>([]);
  const [knownZones, setKnownZones] = useState<string[]>([]);
  const [knownCameras, setKnownCameras] = useState<string[]>([]);
  useEffect(() => {
    const list = events.data;
    if (!list) return;
    setKnownLabels((prev) => mergeSorted(prev, list.map((e) => e.label)));
    setKnownZones((prev) => mergeSorted(prev, list.flatMap((e) => [...e.entered_zones, ...e.zones])));
    setKnownCameras((prev) => mergeSorted(prev, list.map((e) => e.camera)));
  }, [events.data]);

  const cameraOptions = useMemo(
    () => uniqueSorted([...(Array.isArray(cameraList.data) ? cameraList.data.map((c) => c.name) : []), ...knownCameras]),
    [cameraList.data, knownCameras],
  );
  const labelOptions = useMemo(
    () => uniqueSorted([...(Array.isArray(labelsApi.data) ? labelsApi.data : []), ...knownLabels]),
    [labelsApi.data, knownLabels],
  );

  const filters: ReviewFilters = useMemo(() => ({ cameras, labels, zones, query }), [cameras, labels, zones, query]);
  const filterCount = countActiveFilters(filters);
  const hasFilters = filterCount > 0 || !!selection;

  // Markers show everything matching the filters; the cards additionally
  // narrow to the timeline selection.
  const markerEvents = useMemo(() => filterEvents(events.data ?? [], filters), [events.data, filters]);
  const visibleEvents = useMemo(
    () => (selection ? markerEvents.filter((e) => overlapsSelection(e, selection)) : markerEvents),
    [markerEvents, selection],
  );
  const groups = useMemo(() => groupEventsByHour(visibleEvents), [visibleEvents]);

  const changeDay = (next: string) => {
    setDay(next);
    setSelection(undefined);
    setActiveEventId(undefined);
    setPendingScrollId(undefined);
    setSelected(undefined);
    setActionError(undefined);
  };
  const shift = (days: number) => changeDay(dayjs(day).add(days, "day").format(DAY));

  const clearFilters = () => {
    setCameras([]);
    setLabels([]);
    setZones([]);
    setQuery("");
    setSelection(undefined);
    setActiveEventId(undefined);
  };

  const changeView = (value: string) => {
    const next = value === "list" ? "list" : "cards";
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* storage may be unavailable */
    }
  };

  const openEvent = (e: Event) => {
    setSelected(e);
    setActiveEventId(e.id);
    setActionError(undefined);
  };

  const jumpToEvent = useCallback(
    (e: Event) => {
      setActiveEventId(e.id);
      if (selection && !overlapsSelection(e, selection)) setSelection(undefined);
      setPendingScrollId(e.id);
    },
    [selection],
  );

  useEffect(() => {
    if (!pendingScrollId) return;
    const el = document.getElementById(`review-event-${pendingScrollId}`);
    if (!el) return;
    if (typeof el.scrollIntoView === "function") {
      const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    }
    setPendingScrollId(undefined);
  }, [pendingScrollId, visibleEvents]);

  // Oldest first, for previous/next navigation in the drawer.
  const chronological = useMemo(
    () => [...visibleEvents].sort((a, b) => a.start_time - b.start_time || a.id.localeCompare(b.id)),
    [visibleEvents],
  );
  const selectedIndex = selected ? chronological.findIndex((e) => e.id === selected.id) : -1;
  const prevEvent = selectedIndex > 0 ? chronological[selectedIndex - 1] : undefined;
  const nextEvent = selectedIndex >= 0 && selectedIndex < chronological.length - 1 ? chronological[selectedIndex + 1] : undefined;
  const position = selectedIndex >= 0 ? { index: selectedIndex + 1, total: chronological.length } : undefined;

  const navigateTo = (e: Event) => {
    setSelected(e);
    setActiveEventId(e.id);
    setActionError(undefined);
  };

  const remove = async () => {
    if (!selected) return;
    const id = selected.id;
    setDeleting(true);
    setActionError(undefined);
    try {
      await api(`/api/events/${id}`, { method: "DELETE" });
      setSelected(undefined);
      setActiveEventId((prev) => (prev === id ? undefined : prev));
      events.reload();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  const allCount = events.data?.length ?? 0;
  const motionCount = motion.data?.length ?? 0;
  const showTimeline = motionCount > 0 || allCount > 0;
  const countLabel =
    visibleEvents.length === allCount
      ? `${count(allCount, "event")}${allCount >= 100 ? " (the newest 100)" : ""}`
      : `${visibleEvents.length} of ${count(allCount, "event")}`;

  return (
    <Flex
      vertical
      gap={16}
      className="review-page"
      style={{ "--review-accent": token.colorPrimary } as CSSProperties}
    >
      <Card size="small">
        <Flex gap={12} wrap justify="space-between" align="center">
          <Space wrap>
            <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => shift(-1)} />
            <DatePicker
              aria-label="Pick a day"
              allowClear={false}
              value={dayjs(day)}
              onChange={(d) => d && changeDay(d.format(DAY))}
              cellRender={(current, info) => {
                if (info.type !== "date") return info.originNode;
                if (!recorded.data?.[(current as dayjs.Dayjs).format(DAY)]) return info.originNode;
                return (
                  <span style={{ position: "relative", display: "inline-block" }}>
                    {info.originNode}
                    <span
                      aria-hidden
                      style={{
                        position: "absolute",
                        left: "50%",
                        bottom: -4,
                        width: 4,
                        height: 4,
                        borderRadius: 2,
                        background: token.colorPrimary,
                        transform: "translateX(-50%)",
                      }}
                    />
                  </span>
                );
              }}
            />
            <Button icon={<RightOutlined />} aria-label="Next day" onClick={() => shift(1)} />
            <Button onClick={() => changeDay(today)} disabled={day === today}>
              Today
            </Button>
          </Space>
          <Space wrap>
            <Typography.Text strong style={{ fontSize: 15 }}>
              {dayjs(day).format("dddd, MMMM D, YYYY")}
            </Typography.Text>
            <Tooltip title="Reload the day">
              <Button
                icon={<ReloadOutlined />}
                aria-label="Reload the day"
                onClick={() => {
                  events.reload();
                  motion.reload();
                }}
              />
            </Tooltip>
          </Space>
        </Flex>
        <Flex gap={8} wrap align="center" style={{ marginTop: 12 }}>
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            maxTagCount="responsive"
            className="review-filter-select"
            placeholder="All cameras"
            aria-label="Filter by camera"
            style={narrow ? { width: "100%" } : { minWidth: 190 }}
            value={cameras}
            onChange={(v) => setCameras(v)}
            options={cameraOptions.map((c) => ({ value: c, label: c }))}
          />
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            maxTagCount="responsive"
            className="review-filter-select"
            placeholder="All labels"
            aria-label="Filter by label"
            style={narrow ? { width: "100%" } : { minWidth: 170 }}
            value={labels}
            onChange={(v) => setLabels(v)}
            options={labelOptions.map((l) => ({ value: l, label: l }))}
          />
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            maxTagCount="responsive"
            className="review-filter-select"
            placeholder="All zones"
            aria-label="Filter by zone"
            style={narrow ? { width: "100%" } : { minWidth: 160 }}
            value={zones}
            onChange={(v) => setZones(v)}
            options={knownZones.map((z) => ({ value: z, label: z }))}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Search events"
            aria-label="Search events"
            className="review-search"
            style={narrow ? { width: "100%" } : { width: 220 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Tag
            icon={<FilterOutlined />}
            color={filterCount > 0 ? "processing" : undefined}
            style={{ marginInlineEnd: 0 }}
            aria-label={filterCount > 0 ? `${count(filterCount, "filter")} active` : "No filters active"}
          >
            {filterCount > 0 ? `${count(filterCount, "filter")} active` : "Filters"}
          </Tag>
          {hasFilters && (
            <Button type="link" onClick={clearFilters} style={{ paddingInline: 4 }}>
              Clear filters
            </Button>
          )}
          {cameraList.error && <Typography.Text type="warning">Cameras cannot be read: {cameraList.error}</Typography.Text>}
        </Flex>
      </Card>

      <Card
        size="small"
        title="Motion"
        extra={
          <Space size={8} wrap>
            {selection && (
              <Tag
                color="processing"
                icon={<ClockCircleOutlined />}
                closable
                closeIcon={<CloseOutlined aria-label="Clear time selection" />}
                onClose={() => setSelection(undefined)}
                style={{ marginInlineEnd: 0 }}
              >
                {hourMinute(selection.start)} – {hourMinute(selection.end)}
              </Tag>
            )}
            <Typography.Text type="secondary">5 minute bins</Typography.Text>
          </Space>
        }
      >
        {motion.error && (
          <Alert
            type="error"
            showIcon
            title="The motion cannot be read"
            description={motion.error}
            action={
              <Button size="small" onClick={motion.reload}>
                Try again
              </Button>
            }
            style={{ marginBottom: 12 }}
          />
        )}
        {showTimeline ? (
          <ReviewTimeline
            bins={motion.data ?? []}
            events={markerEvents}
            from={from}
            before={before}
            selection={selection}
            onSelectionChange={(next) => setSelection(next)}
            activeEventId={activeEventId}
            onJumpToEvent={jumpToEvent}
          />
        ) : motion.loading || events.loading ? (
          <Skeleton active paragraph={{ rows: 2 }} />
        ) : motion.data !== undefined && !motion.error ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No motion was recorded on this day." />
        ) : null}
      </Card>

      <div data-view={view}>
        <Flex justify="space-between" align="center" wrap gap={8} style={{ marginBottom: 12 }}>
          <Flex align="baseline" gap={8} wrap>
            <Typography.Title level={4} style={{ margin: 0 }}>
              Events
            </Typography.Title>
            {events.data && <Typography.Text type="secondary">{countLabel}</Typography.Text>}
          </Flex>
          <Segmented
            size="small"
            aria-label="Event view"
            value={view}
            onChange={(v) => changeView(String(v))}
            options={[
              { value: "cards", icon: <AppstoreOutlined />, label: "Cards" },
              { value: "list", icon: <UnorderedListOutlined />, label: "List" },
            ]}
          />
        </Flex>

        {events.error && (
          <Alert
            type="error"
            showIcon
            title="The events cannot be read"
            description={events.error}
            action={
              <Button size="small" onClick={events.reload}>
                Try again
              </Button>
            }
            style={{ marginBottom: 12 }}
          />
        )}

        {events.data ? (
          visibleEvents.length === 0 ? (
            <Empty
              description={
                hasFilters
                  ? filterCount === 0 && selection
                    ? "No events in the selected time range."
                    : "No events on this day match the filters."
                  : "No events were recorded on this day."
              }
            >
              {hasFilters && (
                <Button onClick={clearFilters}>{filterCount === 0 && selection ? "Clear selection" : "Clear filters"}</Button>
              )}
            </Empty>
          ) : (
            <Flex vertical gap={16}>
              {groups.map(({ hour, events: list }) => (
                <div key={hour} role="group" aria-label={`Events from ${hourMinute(hour)}`}>
                  <Flex align="baseline" gap={8} style={{ marginBottom: 8 }}>
                    <Typography.Title level={5} style={{ margin: 0 }}>
                      {hourMinute(hour)} – {hourMinute(hour + 3600)}
                    </Typography.Title>
                    <Typography.Text type="secondary">{count(list.length, "event")}</Typography.Text>
                  </Flex>
                  {view === "cards" ? (
                    <Row gutter={[12, 12]}>
                      {list.map((e) => (
                        <Col key={e.id} xs={24} sm={12} lg={8} xl={6}>
                          <EventCard event={e} active={e.id === activeEventId} compact={false} onOpen={openEvent} />
                        </Col>
                      ))}
                    </Row>
                  ) : (
                    <Flex vertical gap={8}>
                      {list.map((e) => (
                        <EventCard key={e.id} event={e} active={e.id === activeEventId} compact onOpen={openEvent} />
                      ))}
                    </Flex>
                  )}
                </div>
              ))}
            </Flex>
          )
        ) : (
          <Row gutter={[12, 12]}>
            {[0, 1, 2, 3].map((i) => (
              <Col key={i} xs={24} sm={12} lg={8} xl={6}>
                <Card size="small">
                  <Skeleton active paragraph={{ rows: 2 }} />
                </Card>
              </Col>
            ))}
          </Row>
        )}
      </div>

      <EventDetailDrawer
        event={selected}
        prev={prevEvent}
        next={nextEvent}
        position={position}
        onClose={() => {
          setSelected(undefined);
          setActionError(undefined);
        }}
        onNavigate={navigateTo}
        onDelete={remove}
        deleting={deleting}
        error={actionError}
        onDismissError={() => setActionError(undefined)}
      />
    </Flex>
  );
}
