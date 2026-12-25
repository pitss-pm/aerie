// Review shows activity over a rolling Last 24 Hours window (the default,
// matching the reference) or a chosen day: a timeline of motion bins and event
// spans with zoom, selection and keyboard control, the events grouped by hour
// as cards or a compact list, filters driven by config and observed data,
// multi-select bulk actions, a Motion review mode with per-camera previews,
// and a detail drawer with clip playback, downloads, playback/share links,
// previous/next navigation and delete. The range, filters, search, mode and
// open event live in the address bar so refresh and shared links restore them.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Empty,
  Flex,
  Grid,
  Input,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Skeleton,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  AppstoreOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  DeleteOutlined,
  FilterOutlined,
  LeftOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
  SyncOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useInRouterContext } from "react-router-dom";
import { api } from "../api";
import type { Camera, Event } from "../types";
import { count } from "../lib/format";
import { usePolling } from "../hooks/usePolling";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useRouteLocationKey } from "../hooks/useRouteLocationKey";
import { REVIEW_EVENT_LIMIT, REVIEW_REFRESH_MS, useReviewDay } from "../hooks/useReviewDay";
import {
  countActiveFilters,
  dayBounds,
  filterEvents,
  formatDayKey,
  formatDayTitle,
  groupEventsByHour,
  hourMinute,
  hourRangeEnd,
  overlapsSelection,
  parseReviewConfig,
  playbackHash,
  playbackHashForEvent,
  quickDays,
  reviewStateFromHash,
  reviewStateToHash,
} from "../lib/review";
import type { ReviewFilters, ReviewPageMode, ReviewUrlState, TimeSelection } from "../lib/review";
import ReviewTimeline from "../components/review/ReviewTimeline";
import ReviewEventCard from "../components/review/ReviewEventCard";
import EventDetailDrawer from "../components/review/EventDetailDrawer";
import MotionReview from "../components/review/MotionReview";
import { useReviewConfig } from "../components/review/useReviewConfig";
import "../components/review/review.css";

const DAY = "YYYY-MM-DD";
const VIEW_KEY = "aerie-review-view";

function mergeSorted(prev: string[], add: string[]): string[] {
  const next = [...new Set([...prev, ...add])].sort((a, b) => a.localeCompare(b));
  return next.length === prev.length && next.every((v, i) => v === prev[i]) ? prev : next;
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

function dayOfHash(hash: string): boolean {
  const i = hash.indexOf("?");
  return i !== -1 && new URLSearchParams(hash.slice(i + 1)).has("day");
}

function previousDayKey(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}-${String(prev.getUTCDate()).padStart(2, "0")}`;
}

function loadView(): "cards" | "list" {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "cards";
  } catch {
    return "cards";
  }
}

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

// Inside the app's HashRouter, follow the router's location so a Link to
// /review (for example re-clicking the active rail item) resets the view the
// same way Back/Forward and a reload do. Direct renders without a router fall
// back to raw hash events.
function RoutedReview() {
  return <ReviewPage locationKey={useRouteLocationKey()} />;
}

export default function Review() {
  return useInRouterContext() ? <RoutedReview /> : <ReviewPage />;
}

function ReviewPage({ locationKey }: { locationKey?: string }) {
  useDocumentTitle("Review - Aerie");
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const narrow = !screens.sm;

  // The initial state comes from the address bar so refresh and shared links
  // reopen the same range, filters and event.
  const initial = useMemo<ReviewUrlState>(
    () => reviewStateFromHash(typeof window === "undefined" ? "" : window.location.hash),
    [],
  );

  const [mode, setMode] = useState<"last24h" | "day">(initial.mode);
  const [day, setDay] = useState(initial.day);
  const [cameras, setCameras] = useState<string[]>(initial.cameras);
  const [labels, setLabels] = useState<string[]>(initial.labels);
  const [zones, setZones] = useState<string[]>(initial.zones);
  const [query, setQuery] = useState(initial.query);
  const [group, setGroup] = useState<string | undefined>(initial.group);
  const [pageMode, setPageMode] = useState<ReviewPageMode>(initial.pageMode);
  const [anchor, setAnchor] = useState(() => Math.floor(Date.now() / 1000));
  const [selection, setSelection] = useState<TimeSelection>();
  const [view, setView] = useState<"cards" | "list">(loadView);
  const [selectedId, setSelectedId] = useState<string | undefined>(initial.event);
  const [activeEventId, setActiveEventId] = useState<string>();
  const [pendingScrollId, setPendingScrollId] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkError, setBulkError] = useState<string>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string>();
  const [linked, setLinked] = useState<{ id: string; event?: Event; error?: string }>();
  const [linkedTurn, setLinkedTurn] = useState(0);
  const linkedReqRef = useRef<string | undefined>(undefined);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const eventsRef = useRef<HTMLDivElement>(null);

  // Node config: clock format, timezone, configured zones/labels and camera
  // groups. A failure keeps the browser fallbacks.
  const configApi = useReviewConfig();
  const configOptions = useMemo(() => parseReviewConfig(configApi.doc), [configApi.doc]);
  const timeConfig = configOptions.time;
  const lastHashRef = useRef(typeof window === "undefined" ? "" : window.location.hash);
  const timezoneRef = useRef(timeConfig.timezone);
  timezoneRef.current = timeConfig.timezone;

  // "Today" is the calendar day of now in the configured timezone, the same
  // zone the day bounds use, not the browser's calendar date.
  const today = formatDayKey(Math.floor(Date.now() / 1000), timeConfig.timezone);
  const yesterday = previousDayKey(today);
  const dayExplicitRef = useRef(typeof window !== "undefined" && dayOfHash(window.location.hash));
  const dayChangedRef = useRef(false);
  const configSettledRef = useRef(false);

  // A bare range=day link had no day parameter; once the config settles,
  // resolve that default in the configured timezone like the Today button.
  useEffect(() => {
    if (!configApi.ready || configSettledRef.current) return;
    configSettledRef.current = true;
    if (mode === "day" && !dayExplicitRef.current && !dayChangedRef.current) {
      setDay(today);
    }
  }, [configApi.ready, mode, today]);

  const loadCameras = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const cameraList = usePolling(loadCameras, 15000);

  // Labels from the configuration are merged with labels seen in events.
  // A failure here is quiet: events still bring their own labels.
  const loadLabels = useCallback(() => api<string[]>("/api/labels"), []);
  const labelsApi = usePolling(loadLabels, 60000);

  // The summary only says which days have recordings, for the dots in the
  // picker; it uses the configured timezone so the dots line up with days.
  const cams = cameras.join(",");
  const loadDays = useCallback(() => {
    // Wait for the config so the calendar uses the configured timezone from
    // the first request instead of fetching once with the browser timezone.
    if (!configApi.ready) return new Promise<Record<string, boolean>>(() => {});
    return api<Record<string, boolean>>(
      "/api/recordings/summary?timezone=" +
        encodeURIComponent(timeConfig.timezone) +
        (cams ? "&cameras=" + encodeURIComponent(cams) : ""),
    );
  }, [configApi.ready, timeConfig.timezone, cams]);
  const recorded = usePolling(loadDays, 60000);

  // The rolling Last 24 Hours window moves forward on every poll tick (and
  // when the tab becomes visible again); a chosen day has fixed bounds.
  useEffect(() => {
    if (mode !== "last24h") return;
    const advance = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      setAnchor(Math.floor(Date.now() / 1000));
    };
    const timer = window.setInterval(advance, REVIEW_REFRESH_MS);
    const onVisible = () => {
      if (!document.hidden) advance();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mode]);

  const rangeWindow = useMemo(() => {
    if (mode === "last24h") return { key: "last24h", from: anchor - 86_400, before: anchor };
    const [from, before] = dayBounds(day, timeConfig.timezone);
    return { key: `day:${day}:${timeConfig.timezone}`, from, before };
  }, [mode, day, anchor, timeConfig.timezone]);

  const { from, before, events, motion, newEventCount, acknowledgeNewEvents } = useReviewDay(
    rangeWindow,
    cameras,
    labels,
    { refreshMs: mode === "last24h" ? 0 : REVIEW_REFRESH_MS, enabled: configApi.ready },
  );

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

  const cameraOptions = useMemo(() => {
    const all = new Set<string>([
      ...(Array.isArray(cameraList.data) ? cameraList.data.map((c) => c.name) : []),
      ...configOptions.cameraOrder,
      ...configOptions.cameraGroups.flatMap((g) => g.cameras),
      ...knownCameras,
    ]);
    const ordered = configOptions.cameraOrder.filter((c) => all.has(c));
    const rest = [...all].filter((c) => !ordered.includes(c)).sort((a, b) => a.localeCompare(b));
    return [...ordered, ...rest];
  }, [cameraList.data, configOptions, knownCameras]);
  const labelOptions = useMemo(
    () => uniqueSorted([...(Array.isArray(labelsApi.data) ? labelsApi.data : []), ...configOptions.labels, ...knownLabels]),
    [labelsApi.data, configOptions.labels, knownLabels],
  );
  const zoneOptions = useMemo(() => uniqueSorted([...configOptions.zones, ...knownZones]), [configOptions.zones, knownZones]);

  // A camera group in a shared link selects that group's cameras once the
  // config is loaded and no cameras were given explicitly.
  useEffect(() => {
    if (!group) return;
    const found = configOptions.cameraGroups.find((g) => g.name === group);
    if (found) setCameras((prev) => (prev.length === 0 ? found.cameras : prev));
  }, [group, configOptions.cameraGroups]);

  // Keep the address bar in sync with the view state (replaceState so typing
  // in search does not flood the history).
  useEffect(() => {
    const next = reviewStateToHash({
      mode,
      day,
      cameras,
      labels,
      zones,
      query,
      event: selectedId,
      group,
      pageMode,
    });
    lastHashRef.current = next;
    if (typeof window !== "undefined" && window.location.hash !== next) {
      window.history.replaceState(null, "", next);
    }
  }, [mode, day, cameras, labels, zones, query, selectedId, group, pageMode]);

  // Back/forward, a shared link, or a router Link to /review (including
  // re-clicking the active rail item) changes the hash under us. Router Link
  // navigation does not fire hashchange, so the router location key re-runs
  // the same sync; the last applied hash skips the duplicate browser event
  // that follows the router update so an in-flight event fetch is not reset.
  useEffect(() => {
    const onHash = () => {
      if (typeof window === "undefined" || !window.location.hash.startsWith("#/review")) return;
      const hash = window.location.hash;
      if (hash === lastHashRef.current) return;
      lastHashRef.current = hash;
      const s = reviewStateFromHash(hash, timezoneRef.current);
      dayExplicitRef.current = dayOfHash(hash);
      dayChangedRef.current = false;
      setMode(s.mode);
      setDay(s.day);
      setCameras(s.cameras);
      setLabels(s.labels);
      setZones(s.zones);
      setQuery(s.query);
      setGroup(s.group);
      setPageMode(s.pageMode);
      setSelectedId(s.event);
      setSelection(undefined);
      setActiveEventId(undefined);
      setSelectedIds(new Set());
      setActionError(undefined);
      setBulkError(undefined);
      setPreviewId(undefined);
      setLinked(undefined);
      linkedReqRef.current = undefined;
      if (s.mode === "last24h") setAnchor(Math.floor(Date.now() / 1000));
    };
    // Only router-driven changes sync here; external hash changes arrive on
    // the hashchange listener, which also keeps working without a router.
    if (locationKey !== undefined) onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [locationKey]);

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
  const groups = useMemo(() => groupEventsByHour(visibleEvents, timeConfig), [visibleEvents, timeConfig]);

  const clearTransient = () => {
    setSelection(undefined);
    setActiveEventId(undefined);
    setPendingScrollId(undefined);
    setSelectedId(undefined);
    setActionError(undefined);
    setSelectedIds(new Set());
    setBulkError(undefined);
    setPreviewId(undefined);
    setLinked(undefined);
    linkedReqRef.current = undefined;
  };

  const changeDay = (next: string) => {
    dayChangedRef.current = true;
    setMode("day");
    setDay(next);
    clearTransient();
  };
  const resetLast24h = () => {
    dayChangedRef.current = false;
    setMode("last24h");
    setAnchor(Math.floor(Date.now() / 1000));
    clearTransient();
  };
  const shift = (days: number) => {
    const base = mode === "day" ? day : today;
    changeDay(dayjs(base).add(days, "day").format(DAY));
  };

  const clearFilters = () => {
    setCameras([]);
    setLabels([]);
    setZones([]);
    setQuery("");
    setGroup(undefined);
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

  const reloadAll = useCallback(() => {
    const now = Math.floor(Date.now() / 1000);
    if (mode === "last24h" && now !== anchor) {
      setAnchor(now);
    } else {
      events.reload();
      motion.reload();
    }
    recorded.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, anchor, events.reload, motion.reload, recorded.reload]);

  const openEvent = (e: Event, trigger?: HTMLElement) => {
    const active =
      trigger ??
      (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null) ??
      document.getElementById(`review-event-${e.id}`);
    returnFocusRef.current = active;
    setSelectedId(e.id);
    setActiveEventId(e.id);
    setActionError(undefined);
    setPreviewId(undefined);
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
      el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
    }
    setPendingScrollId(undefined);
  }, [pendingScrollId, visibleEvents]);

  // The open event is always derived from the latest data by id. When the id
  // is not in the loaded list (a shared link, a filtered-out event or an event
  // that expired) it is fetched once and any 404 becomes an honest error.
  const inList = selectedId ? events.data?.find((e) => e.id === selectedId) : undefined;
  useEffect(() => {
    if (!selectedId) {
      linkedReqRef.current = undefined;
      setLinked((prev) => (prev === undefined ? prev : undefined));
      return;
    }
    if (inList) {
      linkedReqRef.current = undefined;
      setLinked((prev) => (prev === undefined ? prev : undefined));
      return;
    }
    // Wait only while the list request is still loading; once it has settled
    // (even with an error) the event's own endpoint can be asked directly.
    if (events.data === undefined && !events.error) return;
    if (linkedReqRef.current === selectedId) return;
    linkedReqRef.current = selectedId;
    setLinked({ id: selectedId });
    api<Event>(`/api/events/${encodeURIComponent(selectedId)}`)
      .then((event) => {
        if (linkedReqRef.current === selectedId) setLinked({ id: selectedId, event });
      })
      .catch((e: Error) => {
        if (linkedReqRef.current === selectedId) setLinked({ id: selectedId, error: e.message });
      });
  }, [selectedId, inList, events.data, events.error, linkedTurn]);

  const selected = inList ?? (linked && linked.id === selectedId ? linked.event : undefined);
  const loadError = selectedId && !selected && linked && linked.id === selectedId ? linked.error : undefined;
  const detailLoading = !!selectedId && !selected && !loadError;

  // Hour groups can repeat the same clock hour on two calendar days in the
  // rolling window; a day prefix keeps headings and aria labels distinct.
  const groupMeta = useMemo(() => {
    const dayKeys = groups.map((g) => formatDayKey(g.hour, timeConfig.timezone));
    const showDay = mode === "last24h" || new Set(dayKeys).size > 1;
    return groups.map((g, i) => {
      const dayKey = dayKeys[i];
      const dayTag = dayKey === today ? "Today" : dayKey === yesterday ? "Yesterday" : dayjs(dayKey).format("MMM D");
      return { ...g, dayKey, dayTag, showDay };
    });
  }, [groups, mode, timeConfig.timezone, today, yesterday]);

  // Drop selection ids that are no longer in the loaded data (deleted or
  // expired by the node), keeping the remaining selection intact.
  useEffect(() => {
    if (!events.data) return;
    const ids = new Set(events.data.map((e) => e.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (ids.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [events.data]);

  // Oldest first, for previous/next navigation in the drawer.
  const chronological = useMemo(
    () => [...visibleEvents].sort((a, b) => a.start_time - b.start_time || a.id.localeCompare(b.id)),
    [visibleEvents],
  );
  const selectedIndex = selected ? chronological.findIndex((e) => e.id === selected.id) : -1;
  const prevEvent = selectedIndex > 0 ? chronological[selectedIndex - 1] : undefined;
  const nextEvent =
    selectedIndex >= 0 && selectedIndex < chronological.length - 1 ? chronological[selectedIndex + 1] : undefined;
  const position = selectedIndex >= 0 ? { index: selectedIndex + 1, total: chronological.length } : undefined;

  const navigateTo = (e: Event) => {
    setSelectedId(e.id);
    setActiveEventId(e.id);
    setActionError(undefined);
  };

  const closeDrawer = () => {
    setSelectedId(undefined);
    setActionError(undefined);
  };

  const afterClose = () => {
    const el = returnFocusRef.current;
    returnFocusRef.current = null;
    if (el && typeof document !== "undefined" && document.contains(el)) {
      el.focus();
    }
  };

  const remove = async () => {
    if (!selectedId) return;
    const id = selectedId;
    setDeleting(true);
    setActionError(undefined);
    try {
      await api(`/api/events/${encodeURIComponent(id)}`, { method: "DELETE" });
      setSelectedId(undefined);
      setActiveEventId((prev) => (prev === id ? undefined : prev));
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      events.reload();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  // --- Multi-select and bulk delete -----------------------------------------

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const unselectAll = () => setSelectedIds(new Set());

  const deleteSelected = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setBulkDeleting(true);
    setBulkError(undefined);
    const failed: { id: string; message: string }[] = [];
    const succeeded: string[] = [];
    for (const id of ids) {
      try {
        await api(`/api/events/${encodeURIComponent(id)}`, { method: "DELETE" });
        succeeded.push(id);
      } catch (e) {
        failed.push({ id, message: (e as Error).message });
      }
    }
    const done = new Set(succeeded);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of done) next.delete(id);
      return next;
    });
    if (selectedId && done.has(selectedId)) setSelectedId(undefined);
    if (selectedId && done.has(selectedId)) {
      setActiveEventId((prev) => (prev === selectedId ? undefined : prev));
    }
    if (failed.length > 0) {
      setBulkError(
        `Could not delete ${failed.length} of ${count(ids.length, "event")}: ` +
          failed.map((f) => `${f.id}: ${f.message}`).join("; "),
      );
    }
    if (succeeded.length > 0) events.reload();
    setBulkDeleting(false);
  };

  const selectAllVisible = useCallback(() => {
    setSelectedIds(new Set(visibleEvents.map((e) => e.id)));
  }, [visibleEvents]);

  // Keyboard: Ctrl/Cmd+A selects every visible event, Escape clears the
  // selection when no drawer is open.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      const t = ev.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if ((ev.key === "a" || ev.key === "A") && (ev.ctrlKey || ev.metaKey)) {
        if (filtersOpen) return;
        ev.preventDefault();
        selectAllVisible();
        return;
      }
      if (ev.key === "Escape" && !selectedId && !filtersOpen && selectedIds.size > 0) {
        setSelectedIds(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectAllVisible, selectedId, selectedIds.size, filtersOpen]);

  const scrollToTop = () => {
    const el = eventsRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    }
  };

  const newItems = () => {
    acknowledgeNewEvents();
    reloadAll();
    scrollToTop();
  };

  const openPlayback = (camera: string, time: number) => {
    if (typeof window !== "undefined") window.location.hash = playbackHash(camera, time, timeConfig);
  };

  const allCount = events.data?.length ?? 0;
  const motionCount = motion.data?.length ?? 0;
  const showTimeline = motionCount > 0 || allCount > 0;
  const truncated = allCount >= REVIEW_EVENT_LIMIT;
  const countLabel =
    visibleEvents.length === allCount
      ? `${count(allCount, "event")}${truncated ? " (the newest 500)" : ""}`
      : `${visibleEvents.length} of ${count(allCount, "event")}${truncated ? " (the newest 500)" : ""}`;

  const shareState: ReviewUrlState = {
    mode,
    day,
    cameras,
    labels,
    zones,
    query,
    event: selectedId,
    group,
    pageMode,
  };
  const shareBase =
    typeof window !== "undefined" ? window.location.href.split("#")[0] : "";
  const shareUrl = shareBase + reviewStateToHash({ ...shareState, event: selected?.id ?? selectedId });

  const hasSelection = selectedIds.size > 0;

  // Filter controls are rendered inline on desktop and inside a bottom sheet
  // on phones so the timeline and cards stay above the fold.
  const cameraSelect = (style?: CSSProperties) => (
    <Select
      mode="multiple"
      allowClear
      showSearch
      optionFilterProp="label"
      maxTagCount="responsive"
      className="review-filter-select"
      placeholder="All cameras"
      aria-label="Filter by camera"
      style={style ?? (narrow ? { width: "100%" } : { minWidth: 190 })}
      value={cameras}
      onChange={(v) => {
        setCameras(v);
        setGroup(undefined);
      }}
      options={cameraOptions.map((c) => ({ value: c, label: c }))}
    />
  );
  const groupSelect = (style?: CSSProperties) =>
    configOptions.cameraGroups.length > 0 ? (
      <Select
        allowClear
        placeholder="Camera group"
        aria-label="Filter by camera group"
        className="review-filter-select"
        style={style ?? (narrow ? { width: "100%" } : { minWidth: 170 })}
        value={group}
        onChange={(v) => {
          if (!v) {
            setGroup(undefined);
            return;
          }
          const found = configOptions.cameraGroups.find((g) => g.name === v);
          if (found) {
            setGroup(found.name);
            setCameras(found.cameras);
          }
        }}
        options={configOptions.cameraGroups.map((g) => ({ value: g.name, label: `${g.name} (${g.cameras.length})` }))}
      />
    ) : null;
  const labelSelect = (style?: CSSProperties) => (
    <Select
      mode="multiple"
      allowClear
      showSearch
      optionFilterProp="label"
      maxTagCount="responsive"
      className="review-filter-select"
      placeholder="All labels"
      aria-label="Filter by label"
      style={style ?? (narrow ? { width: "100%" } : { minWidth: 170 })}
      value={labels}
      onChange={(v) => setLabels(v)}
      options={labelOptions.map((l) => ({ value: l, label: l }))}
    />
  );
  const zoneSelect = (style?: CSSProperties) => (
    <Select
      mode="multiple"
      allowClear
      showSearch
      optionFilterProp="label"
      maxTagCount="responsive"
      className="review-filter-select"
      placeholder="All zones"
      aria-label="Filter by zone"
      style={style ?? (narrow ? { width: "100%" } : { minWidth: 160 })}
      value={zones}
      onChange={(v) => setZones(v)}
      options={zoneOptions.map((z) => ({ value: z, label: z }))}
    />
  );
  const searchInput = (style?: CSSProperties) => (
    <Input
      allowClear
      prefix={<SearchOutlined />}
      placeholder="Search events"
      aria-label="Search events"
      className="review-search"
      style={style ?? (narrow ? { width: "100%" } : { width: 220 })}
      value={query}
      onChange={(e) => setQuery(e.target.value)}
    />
  );
  const filterTag = (
    <Tag
      icon={<FilterOutlined />}
      color={filterCount > 0 ? "processing" : undefined}
      style={{ marginInlineEnd: 0 }}
      aria-live="polite"
      aria-label={filterCount > 0 ? `${count(filterCount, "filter")} active` : "No filters active"}
    >
      {filterCount > 0 ? `${count(filterCount, "filter")} active` : "Filters"}
    </Tag>
  );

  return (
    <Flex
      vertical
      gap={narrow ? 10 : 16}
      className="review-page"
      style={{ "--review-accent": token.colorPrimary } as CSSProperties}
    >
      <Card size="small" className="review-header-card">
        <Flex gap={8} wrap justify="space-between" align="center">
          <Space wrap size={6}>
            <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => shift(-1)} />
            <DatePicker
              aria-label="Pick a day"
              allowClear={mode === "day"}
              value={mode === "day" ? dayjs(day) : undefined}
              defaultPickerValue={dayjs(today)}
              placeholder="Pick a day"
              showToday={false}
              classNames={{ popup: { root: "review-datepicker" } }}
              onChange={(d) => {
                if (d) changeDay(d.format(DAY));
                else resetLast24h();
              }}
              disabledDate={(current) => !!current && current.format(DAY) > today}
              cellRender={(current, info) => {
                if (info.type !== "date") return info.originNode;
                const key = dayjs(current as dayjs.Dayjs).format(DAY);
                const isToday = key === today;
                const hasRecordings = !!recorded.data?.[key];
                if (!isToday && !hasRecordings) return info.originNode;
                return (
                  <span
                    className={`review-calendar-day${isToday ? " review-calendar-day--today" : ""}`}
                    data-today={isToday ? "true" : undefined}
                    aria-current={isToday ? "date" : undefined}
                    style={{ position: "relative", display: "inline-block" }}
                  >
                    {info.originNode}
                    {hasRecordings && (
                      <span
                        role="img"
                        aria-label={`Recordings available on ${key}`}
                        title="Recordings available"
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
                    )}
                  </span>
                );
              }}
            />
            <Button
              icon={<RightOutlined />}
              aria-label="Next day"
              onClick={() => shift(1)}
              disabled={mode === "day" && day >= today}
            />
            {mode === "day" && (
              <Button icon={<ClockCircleOutlined />} onClick={resetLast24h} aria-label="Reset to Last 24 Hours">
                Last 24 Hours
              </Button>
            )}
          </Space>
          <Space wrap size={6}>
            <Typography.Text strong style={{ fontSize: 15 }} aria-live="polite">
              {mode === "last24h" ? "Last 24 Hours" : formatDayTitle(day)}
            </Typography.Text>
            <Tooltip title="Reload the day">
              <Button icon={<ReloadOutlined />} aria-label="Reload the day" onClick={reloadAll} />
            </Tooltip>
          </Space>
        </Flex>

        <div className="review-quick-days" role="group" aria-label="Recent days">
          {quickDays(today).map(({ key, label }) => {
            const chosen = mode === "day" && day === key;
            const hasRecordings = !!recorded.data?.[key];
            return (
              <Button
                key={key}
                type={chosen ? "primary" : "default"}
                aria-pressed={chosen}
                title={`${formatDayTitle(key)}${hasRecordings ? ", has recordings" : ""}`}
                onClick={() => changeDay(key)}
              >
                {label}
                {hasRecordings && <span className="review-quick-day-dot" aria-hidden />}
              </Button>
            );
          })}
        </div>

        <Flex gap={8} wrap align="center" justify="space-between" style={{ marginTop: narrow ? 8 : 12 }}>
          <Segmented
            size="small"
            aria-label="Review mode"
            value={pageMode}
            onChange={(v) => setPageMode(v === "motion" ? "motion" : "events")}
            options={[
              { value: "events", label: "Events" },
              { value: "motion", label: "Motion" },
            ]}
          />
          {!narrow && (
            <Flex gap={8} wrap align="center" style={{ flex: 1, justifyContent: "flex-end" }}>
              {cameraSelect()}
              {groupSelect()}
              {labelSelect()}
              {zoneSelect()}
              {searchInput()}
              {filterTag}
              <Button
                type="link"
                onClick={clearFilters}
                style={{ paddingInline: 4, visibility: hasFilters ? "visible" : "hidden" }}
              >
                Clear filters
              </Button>
              {cameraList.error && (
                <Typography.Text type="warning">Cameras cannot be read: {cameraList.error}</Typography.Text>
              )}
            </Flex>
          )}
        </Flex>

        {narrow && (
          <>
            <Flex gap={8} wrap align="center" style={{ marginTop: 8 }}>
              {searchInput({ flex: 1, minWidth: 150, width: "auto" })}
              <Badge count={filterCount} size="small">
                <Button
                  icon={<FilterOutlined />}
                  onClick={() => setFiltersOpen(true)}
                  aria-label={filterCount > 0 ? `Filters, ${count(filterCount, "filter")} active` : "Filters"}
                >
                  Filters
                </Button>
              </Badge>
              {hasFilters && (
                <Button type="link" onClick={clearFilters} style={{ paddingInline: 4 }}>
                  Clear filters
                </Button>
              )}
            </Flex>
            <Flex gap={6} wrap align="center" style={{ marginTop: 6 }}>
              {filterTag}
              {selection && (
                <Tag
                  color="processing"
                  icon={<ClockCircleOutlined />}
                  closable
                  closeIcon={<CloseOutlined aria-label="Clear time selection" />}
                  onClose={() => setSelection(undefined)}
                  style={{ marginInlineEnd: 0 }}
                >
                  {hourMinute(selection.start, timeConfig)} – {hourMinute(selection.end, timeConfig)}
                </Tag>
              )}
              {cameraList.error && (
                <Typography.Text type="warning">Cameras cannot be read: {cameraList.error}</Typography.Text>
              )}
            </Flex>
            <Drawer
              title="Filters"
              placement="bottom"
              height={460}
              open={filtersOpen}
              onClose={() => setFiltersOpen(false)}
              className="review-filter-drawer"
            >
              <Flex vertical gap={12}>
                {cameraSelect({ width: "100%" })}
                {groupSelect({ width: "100%" })}
                {labelSelect({ width: "100%" })}
                {zoneSelect({ width: "100%" })}
                <Flex justify="space-between" align="center" wrap gap={8}>
                  <Button onClick={clearFilters}>Clear filters</Button>
                  <Button type="primary" onClick={() => setFiltersOpen(false)}>
                    Done
                  </Button>
                </Flex>
              </Flex>
            </Drawer>
          </>
        )}
      </Card>

      {newEventCount > 0 && (
        <div className="review-new-items">
          <Button
            type="primary"
            icon={<SyncOutlined />}
            aria-label="View new review items"
            onClick={newItems}
          >
            New Items To Review
          </Button>
        </div>
      )}

      {pageMode === "motion" ? (
        <Card size="small" title="Motion review" className="review-motion-card">
          <MotionReview
            from={from}
            before={before}
            cameras={cameras}
            allCameras={cameraOptions}
            motionBins={motion.data ?? []}
            events={markerEvents}
            timeConfig={timeConfig}
            refreshMs={mode === "last24h" ? 0 : REVIEW_REFRESH_MS}
            resetKey={rangeWindow.key}
            onOpenEvent={(e) => openEvent(e)}
            onOpenPlayback={openPlayback}
          />
        </Card>
      ) : (
        <>
          <Card
            size="small"
            title="Motion"
            className="review-timeline-card"
            extra={
              <Space size={8} wrap>
                {!narrow && selection && (
                  <Tag
                    color="processing"
                    icon={<ClockCircleOutlined />}
                    closable
                    closeIcon={<CloseOutlined aria-label="Clear time selection" />}
                    onClose={() => setSelection(undefined)}
                    style={{ marginInlineEnd: 0 }}
                  >
                    {hourMinute(selection.start, timeConfig)} – {hourMinute(selection.end, timeConfig)}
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
                compact={narrow}
                timeConfig={timeConfig}
                resetKey={rangeWindow.key}
              />
            ) : motion.loading || events.loading ? (
              <Skeleton active paragraph={{ rows: 2 }} />
            ) : motion.data !== undefined && !motion.error ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No motion was recorded on this day." />
            ) : null}
          </Card>

          <div data-view={view} className="review-events" ref={eventsRef}>
            <Flex justify="space-between" align="center" wrap gap={8} style={{ marginBottom: narrow ? 8 : 12 }}>
              <Flex align="baseline" gap={8} wrap>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  Events
                </Typography.Title>
                {events.data && (
                  <Typography.Text type="secondary" aria-live="polite">
                    {countLabel}
                  </Typography.Text>
                )}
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

            {hasSelection && (
              <Flex
                className="review-bulk-bar"
                role="toolbar"
                aria-label="Bulk actions"
                align="center"
                wrap
                gap={8}
                style={{
                  marginBottom: 12,
                  padding: "8px 10px",
                  borderRadius: token.borderRadius,
                  background: token.colorFillQuaternary,
                }}
              >
                <Typography.Text strong aria-live="polite">
                  {selectedIds.size} selected
                </Typography.Text>
                <Button size="small" onClick={unselectAll}>
                  Unselect
                </Button>
                <Tooltip title="Export is not supported by this node yet (POST /api/export returns 501).">
                  <span>
                    <Button size="small" disabled>
                      Export
                    </Button>
                  </span>
                </Tooltip>
                <Tooltip title="Mark reviewed is not supported by this node yet (POST /api/reviews/viewed returns 501).">
                  <span>
                    <Button size="small" disabled>
                      Mark reviewed
                    </Button>
                  </span>
                </Tooltip>
                <Popconfirm
                  title={`Delete ${selectedIds.size} selected ${selectedIds.size === 1 ? "event" : "events"}?`}
                  description="Their recordings stay."
                  okText="Delete"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => {
                    void deleteSelected();
                  }}
                >
                  <Button size="small" danger icon={<DeleteOutlined />} loading={bulkDeleting} aria-label="Delete selected">
                    Delete selected
                  </Button>
                </Popconfirm>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Export and Mark reviewed are not available on this node.
                </Typography.Text>
              </Flex>
            )}

            {bulkError && (
              <Alert
                type="error"
                showIcon
                closable
                title="Some events could not be deleted"
                description={bulkError}
                onClose={() => setBulkError(undefined)}
                style={{ marginBottom: 12 }}
              />
            )}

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
                    <Button onClick={clearFilters}>
                      {filterCount === 0 && selection ? "Clear selection" : "Clear filters"}
                    </Button>
                  )}
                </Empty>
              ) : (
                <Flex vertical gap={narrow ? 12 : 16}>
                  {groupMeta.map(({ hour, events: list, dayKey, dayTag, showDay }) => {
                    const headingPrefix = showDay ? `${dayTag} ` : "";
                    return (
                      <div
                        key={hour}
                        role="group"
                        aria-label={`Events from ${headingPrefix}${hourMinute(hour, timeConfig)}`}
                      >
                        <Flex align="baseline" gap={8} style={{ marginBottom: narrow ? 6 : 8 }}>
                          <Typography.Title level={5} style={{ margin: 0, fontSize: narrow ? 14 : undefined }}>
                            {headingPrefix}
                            {hourMinute(hour, timeConfig)} – {hourMinute(hourRangeEnd(hour, timeConfig), timeConfig)}
                          </Typography.Title>
                          <Typography.Text type="secondary">{count(list.length, "event")}</Typography.Text>
                          {showDay && (
                            <Typography.Text type="secondary" style={{ fontSize: 12 }} data-day={dayKey}>
                              {dayKey}
                            </Typography.Text>
                          )}
                        </Flex>
                      {view === "cards" ? (
                        <Row gutter={[12, 12]}>
                          {list.map((e) => (
                            <Col key={e.id} xs={24} sm={12} lg={8} xl={6}>
                              <ReviewEventCard
                                event={e}
                                active={e.id === activeEventId}
                                selected={selectedIds.has(e.id)}
                                compact={false}
                                previewing={previewId === e.id}
                                timeConfig={timeConfig}
                                onOpen={openEvent}
                                onToggleSelect={toggleSelected}
                                onPreviewStart={setPreviewId}
                                onPreviewEnd={(id) => setPreviewId((cur) => (cur === id ? undefined : cur))}
                              />
                            </Col>
                          ))}
                        </Row>
                      ) : (
                        <Flex vertical gap={8}>
                          {list.map((e) => (
                            <ReviewEventCard
                              key={e.id}
                              event={e}
                              active={e.id === activeEventId}
                              selected={selectedIds.has(e.id)}
                              compact
                              previewing={previewId === e.id}
                              timeConfig={timeConfig}
                              onOpen={openEvent}
                              onToggleSelect={toggleSelected}
                              onPreviewStart={setPreviewId}
                              onPreviewEnd={(id) => setPreviewId((cur) => (cur === id ? undefined : cur))}
                            />
                          ))}
                        </Flex>
                      )}
                    </div>
                    );
                  })}
                </Flex>
              )
            ) : events.loading ? (
              <Row gutter={[12, 12]} role="status" aria-label="Loading events">
                {[0, 1, 2, 3].map((i) => (
                  <Col key={i} xs={24} sm={12} lg={8} xl={6}>
                    <Card size="small">
                      <Skeleton active paragraph={{ rows: 2 }} />
                    </Card>
                  </Col>
                ))}
              </Row>
            ) : null}
          </div>
        </>
      )}

      <EventDetailDrawer
        open={!!selectedId}
        event={selected}
        loading={detailLoading}
        loadError={loadError}
        onRetry={() => {
          linkedReqRef.current = undefined;
          setLinked(undefined);
          setLinkedTurn((n) => n + 1);
        }}
        prev={prevEvent}
        next={nextEvent}
        position={position}
        onClose={closeDrawer}
        onAfterClose={afterClose}
        onNavigate={navigateTo}
        onDelete={remove}
        deleting={deleting}
        actionError={actionError}
        onDismissError={() => setActionError(undefined)}
        timeConfig={timeConfig}
        shareUrl={shareUrl}
        playbackUrl={selected ? playbackHashForEvent(selected, timeConfig) : undefined}
      />
    </Flex>
  );
}
