// Playback page: watch a camera's recordings for a day, one recording or a
// time range at a time, with a day overview, hour strip and shared timeline.
// Camera, day, range and filter live in the hash query so links, reloads and
// Back/Forward restore the view; the clock format and timezone follow
// /api/config.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Flex,
  Row,
  Segmented,
  Select,
  Skeleton,
  Space,
  Table,
  Tag,
  TimePicker,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  ClockCircleOutlined,
  LeftOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RightOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";
import { useInRouterContext } from "react-router-dom";
import { useRouteLocationKey } from "../hooks/useRouteLocationKey";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { api } from "../api";
import type { Camera } from "../types";
import { clock as formatClock, count, size } from "../lib/format";
import { usePolling } from "../hooks/usePolling";
import { usePlaybackDay } from "../hooks/usePlaybackDay";
import {
  DAY,
  DEFAULT_CLOCK,
  clampSpan,
  clockFromConfig,
  dayKey,
  filterRecordings,
  hourOf,
  hourSpans,
  length,
  nextRecording,
  overlaps,
  pickerDayjs,
  pickerRange,
  playbackHash,
  playbackStateFromHash,
  rangeLabel,
  recordingAt,
  recordingEnd,
  snapRange,
  summaryForDay,
  summaryTotals,
  timeOf,
  todayKey,
  totals,
  type PlaybackClock,
  type PlaybackRange,
  type Recording,
  type RecordingFilter,
} from "../lib/playback";
import PlaybackHours from "../components/PlaybackHours";
import PlaybackPlayer from "../components/PlaybackPlayer";
import type { PlaybackPlayerHandle } from "../components/PlaybackPlayer";
import PlaybackTimeline from "../components/PlaybackTimeline";
import type { TimelineEvent } from "../lib/timeline";

type RangePickerValue = [Dayjs | null, Dayjs | null] | null;
type PlaybackConfig = { ui?: { time_format?: string; timezone?: string } };

// Field puts a visible name above one control.
function Field({ label, children, style }: { label: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, ...style }}>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
      {children}
    </div>
  );
}

// RecordingsCard lists one camera's recordings for one day with totals,
// motion and object filters, sorting and a selected state for the one in the
// player.
function RecordingsCard({
  camera,
  day,
  selected,
  filter,
  clock,
  onFilterChange,
  onPlay,
  recordings,
  error,
  loading,
  onReload,
}: {
  camera: string;
  day: Dayjs;
  selected?: string;
  filter: RecordingFilter;
  clock: PlaybackClock;
  onFilterChange: (f: RecordingFilter) => void;
  onPlay: (r: Recording) => void;
  recordings: Recording[] | undefined;
  error?: string;
  loading: boolean;
  onReload: () => void;
}) {
  const { token } = theme.useToken();
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [filter, camera, day]);

  const all = recordings ?? [];
  const filtered = useMemo(() => filterRecordings(all, filter), [all, filter]);
  const shown = filter === "all" ? all : filtered;
  const t = useMemo(() => totals(shown), [shown]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
  const currentPage = Math.min(page, pageCount);

  const columns: ColumnsType<Recording> = [
    {
      title: "Start",
      dataIndex: "start_time",
      key: "start_time",
      render: (v: number) => <span title={formatClock(v)}>{timeOf(v, clock)}</span>,
      sorter: (a, b) => a.start_time - b.start_time,
      defaultSortOrder: "descend",
    },
    {
      title: "Length",
      dataIndex: "duration",
      key: "duration",
      render: (d: number) => length(d),
      sorter: (a, b) => a.duration - b.duration,
    },
    {
      title: "Size",
      dataIndex: "segment_size",
      key: "segment_size",
      render: (m: number) => size(m * 1024 * 1024),
      sorter: (a, b) => a.segment_size - b.segment_size,
    },
    {
      title: "Motion",
      dataIndex: "motion",
      key: "motion",
      render: (m: number, r: Recording) => (
        <Space size={4} wrap>
          {m > 0 ? <Tag color="orange">{m}</Tag> : <Tag>none</Tag>}
          {r.objects > 0 && <Tag color="purple">{r.objects} obj</Tag>}
        </Space>
      ),
      sorter: (a, b) => a.motion - b.motion,
    },
    {
      title: "",
      key: "play",
      width: 104,
      render: (_: unknown, r: Recording) => {
        const active = r.id === selected;
        const at = timeOf(r.start_time, clock);
        return (
          <Button
            type="link"
            size="small"
            icon={<PlayCircleOutlined />}
            aria-label={active ? `Playing the recording at ${at}` : `Play the recording at ${at}`}
            onClick={(e) => {
              e.stopPropagation();
              onPlay(r);
            }}
          >
            {active ? "Playing" : "Play"}
          </Button>
        );
      },
    },
  ];

  return (
    <Card
      size="small"
      title="Recordings"
      extra={
        <Tooltip title="Reload the recordings">
          <Button
            size="small"
            type="text"
            icon={<ReloadOutlined />}
            aria-label="Reload the recordings"
            onClick={onReload}
          />
        </Tooltip>
      }
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          title="The recordings cannot be read"
          description={error}
          action={
            <Button size="small" onClick={onReload}>
              Try again
            </Button>
          }
        />
      ) : recordings && recordings.length === 0 ? (
        <Empty
          description={<Typography.Text type="secondary">No recordings for {camera} on this day.</Typography.Text>}
        />
      ) : (
        <Flex vertical gap={8}>
          {recordings && recordings.length > 0 && (
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              {count(shown.length, "recording")} · {length(t.duration)} · {size(t.bytes)}
              {t.motion > 0 && ` · ${t.motion} with motion`}
              {filter !== "all" ? " (filtered)" : ""}
            </Typography.Text>
          )}
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Segmented
              size="small"
              value={filter}
              onChange={(v) => onFilterChange(v as RecordingFilter)}
              options={[
                { label: "All", value: "all" },
                { label: "Motion", value: "motion" },
                { label: "Objects", value: "objects" },
              ]}
            />
            {recordings && filter !== "all" && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {filtered.length} of {recordings.length}
              </Typography.Text>
            )}
          </Flex>
          {recordings && filtered.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                filter === "objects"
                  ? "No recordings with objects on this day."
                  : "No recordings with motion on this day."
              }
            >
              <Button size="small" onClick={() => onFilterChange("all")}>
                Show all recordings
              </Button>
            </Empty>
          ) : (
            <Table<Recording>
              rowKey="id"
              size="small"
              loading={loading}
              columns={columns}
              dataSource={filtered}
              scroll={{ x: 380 }}
              pagination={
                filtered.length > 20
                  ? { pageSize: 20, current: currentPage, onChange: setPage, showSizeChanger: false }
                  : false
              }
              onRow={(r) => ({
                onClick: () => onPlay(r),
                style: {
                  cursor: "pointer",
                  background: r.id === selected ? token.colorPrimaryBg : undefined,
                },
              })}
            />
          )}
        </Flex>
      )}
    </Card>
  );
}

type PlaybackPageProps = {
  /** Changes whenever React Router navigates (links, Back/Forward, sidebar). */
  locationKey?: string;
};

// Inside the app's HashRouter, follow the router's location so a sidebar link
// (for example clicking Playback while already on Playback) updates the view
// the same way Back/Forward and a reload do. Direct unit renders without a
// router fall back to raw hash events.
function RoutedPlayback() {
  return <PlaybackPage locationKey={useRouteLocationKey()} />;
}

export default function Playback() {
  return useInRouterContext() ? <RoutedPlayback /> : <PlaybackPage />;
}

function PlaybackPage({ locationKey }: PlaybackPageProps) {
  useDocumentTitle("Playback - Aerie");
  const { token } = theme.useToken();
  const initial = useMemo(() => playbackStateFromHash(typeof window === "undefined" ? "" : window.location.hash), []);
  const dayFromHashRef = useRef(!!initial.day);
  const [camera, setCamera] = useState<string | undefined>(initial.camera);
  // The linked day is kept as written until /api/config says which calendar
  // date is "today" in the configured timezone; only then is a future day
  // clamped, so a browser behind the configured zone does not discard it.
  const [day, setDay] = useState<Dayjs>(() => (initial.day ? dayjs(initial.day) : dayjs()));
  const [range, setRange] = useState<PlaybackRange | null>(initial.range);
  const [clip, setClip] = useState<PlaybackRange | null>(null);
  const [pinned, setPinned] = useState<Recording[] | null>(null);
  const [cursor, setCursor] = useState<number | null>(initial.range?.from ?? initial.at ?? null);
  const [playWall, setPlayWall] = useState<number | null>(initial.range?.from ?? null);
  // A jump link (#/playback?camera=&day=&at=) from Events or Review stays in
  // the address bar as `at=` until the user picks another view or range.
  // jumpSeq makes every history entry that carries the same `at=` re-run the
  // jump resolution after Back/Forward instead of depending on recList identity.
  const [jumpAt, setJumpAt] = useState<number | null>(initial.at ?? null);
  const [jumpSeq, setJumpSeq] = useState(0);
  const jumpedRef = useRef(false);
  const [playback, setPlayback] = useState<{ playing: boolean; ended: boolean }>({ playing: false, ended: false });
  const [notice, setNotice] = useState<string>();
  const [filter, setFilter] = useState<RecordingFilter>(initial.filter);
  const [scrub, setScrub] = useState<number | null>(null);
  const [pendingNow, setPendingNow] = useState<number | null>(null);
  const [nextAfter, setNextAfter] = useState<Recording | null | undefined>(undefined);
  const [nextChecked, setNextChecked] = useState(false);
  const playerRef = useRef<PlaybackPlayerHandle>(null);
  const mountedRef = useRef(false);
  const skipPushRef = useRef(false);
  const lastAppliedHashRef = useRef<string | null>(null);

  const loadCameras = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const { data: cameras, error: camerasError, reload: reloadCameras } = usePolling(loadCameras, 30000);

  const loadConfig = useCallback(() => api<PlaybackConfig>("/api/config"), []);
  const configQuery = usePolling(loadConfig, 60000);
  const configReady = configQuery.data !== undefined || !!configQuery.error;
  const clock = useMemo<PlaybackClock>(
    () => (configQuery.data ? clockFromConfig(configQuery.data.ui) : DEFAULT_CLOCK),
    [configQuery.data],
  );
  const timezone = clock.timezone;
  const timezoneRef = useRef(timezone);
  timezoneRef.current = timezone;
  const todayStr = todayKey(timezone);
  const configReadyRef = useRef(false);
  configReadyRef.current = configReady;

  // A camera from the link may be gone; fall back to the first camera.
  useEffect(() => {
    if (!cameras || cameras.length === 0) return;
    if (!camera || !cameras.some((c) => c.name === camera)) {
      setCamera(cameras[0].name);
    }
  }, [camera, cameras]);

  // The configured timezone decides which calendar date is "today". Once the
  // config arrives, move the initial browser-today view (or an out-of-range
  // linked day) onto the configured timezone's today; a linked valid day stays.
  const dayStr = day.format(DAY);
  const [todaySynced, setTodaySynced] = useState(false);
  useEffect(() => {
    if (!configReady || todaySynced) return;
    const tzToday = todayKey(timezone);
    if (!dayFromHashRef.current || dayStr > tzToday) {
      // Correct the initial browser-today day without adding a history entry.
      skipPushRef.current = true;
      setDay(dayjs(tzToday));
    }
    setTodaySynced(true);
  }, [configReady, todaySynced, timezone, dayStr]);

  const isToday = dayStr === todayStr;
  const dataReady = configReady && todaySynced;
  // Do not fetch a day's data until the configured timezone and its "today"
  // are known, so the browser-today bounds are never queried by mistake.
  const data = usePlaybackDay(dataReady ? camera : undefined, dayStr, timezone);
  const {
    from,
    before,
    recordings,
    summary,
    summaryError,
    summaryLoading,
    summaryReload,
    days,
    daysError,
    daysReload,
    eventDays,
    eventDaysError,
    eventDaysReload,
    motion,
    motionError,
    motionLoading,
    motionReload,
    events,
    eventsError,
    eventsLoading,
    eventsReload,
    eventsTruncated,
    reload,
  } = data;
  const recList = recordings.data;
  const playerRecordings = pinned ?? recList;

  const spans = useMemo(() => hourSpans(dayStr, timezone), [dayStr, timezone]);
  const hours = useMemo(() => summaryForDay(summary, dayStr)?.hours ?? [], [summary, dayStr]);
  const hourTotals = useMemo(() => summaryTotals(hours), [hours]);
  const hoursText = useMemo(() => {
    if (summary === undefined) return summaryError ? "Hour summary is unavailable" : "Loading hours…";
    if (hours.length === 0) return "No recordings on this day";
    return `${length(hourTotals.duration)} recorded${hourTotals.motion > 0 ? ` · ${hourTotals.motion} motion` : ""}${
      hourTotals.events > 0 ? ` · ${hourTotals.events} ${hourTotals.events === 1 ? "event" : "events"}` : ""
    }`;
  }, [summary, summaryError, hours, hourTotals]);

  const playlist = useMemo(
    () =>
      clip && camera
        ? `/vod/${encodeURIComponent(camera)}/start/${clip.from.toFixed(3)}/end/${clip.to.toFixed(3)}/master.m3u8`
        : null,
    [camera, clip],
  );

  const selectedHour = useMemo(() => {
    if (!range) return null;
    const found = spans.find((s) => range.from === s.from && range.to === s.to);
    return found ? found.index : null;
  }, [range, spans]);

  // The range picker displays and accepts wall clock times in the configured
  // timezone, so typing back what it shows selects that same range.
  const rangePickerValue: RangePickerValue = range
    ? [pickerDayjs(range.from, clock), pickerDayjs(range.to, clock)]
    : null;

  // Keep camera, day, range and filter in the hash query. The first write
  // replaces the entry; later user actions push a history entry so Back and
  // Forward walk through playback views.
  const nextHash = useMemo(
    () =>
      playbackHash({
        camera,
        day: dayStr,
        range: jumpAt != null ? null : range,
        filter,
        at: jumpAt ?? undefined,
      }),
    [camera, dayStr, range, filter, jumpAt],
  );
  useEffect(() => {
    if (!camera || !dataReady) return;
    const current = typeof window === "undefined" ? "" : window.location.hash;
    if (current === nextHash) {
      mountedRef.current = true;
      skipPushRef.current = false;
      lastAppliedHashRef.current = current;
      return;
    }
    const method = !mountedRef.current || skipPushRef.current ? "replaceState" : "pushState";
    window.history[method](null, "", nextHash);
    mountedRef.current = true;
    skipPushRef.current = false;
    lastAppliedHashRef.current = nextHash;
  }, [camera, nextHash, dataReady]);

  // Back/forward, a link or a router navigation changes the hash under us.
  // The same hash can arrive from several events at once (popstate plus
  // hashchange plus the router), so each hash is applied only once.
  useEffect(() => {
    const apply = () => {
      const hash = typeof window === "undefined" ? "" : window.location.hash;
      if (!hash.startsWith("#/playback")) return;
      if (hash === lastAppliedHashRef.current) return;
      lastAppliedHashRef.current = hash;
      const parsed = playbackStateFromHash(hash);
      skipPushRef.current = true;
      const list = cameras ?? [];
      const nextCam = parsed.camera && list.some((c) => c.name === parsed.camera) ? parsed.camera : list[0]?.name ?? parsed.camera;
      setCamera(nextCam);
      const tzToday = todayKey(timezoneRef.current);
      if (parsed.day) {
        const d = dayjs(parsed.day);
        setDay(configReadyRef.current && d.format(DAY) > tzToday ? dayjs(tzToday) : d);
      } else {
        setDay(dayjs(tzToday));
      }
      setFilter(parsed.filter);
      jumpedRef.current = false;
      setJumpSeq((n) => n + 1);
      setNotice(undefined);
      setScrub(null);
      setPendingNow(null);
      setPlayback({ playing: false, ended: false });
      setNextAfter(undefined);
      setNextChecked(false);
      setPinned(null);
      if (parsed.at !== undefined) {
        setJumpAt(parsed.at);
        setRange(null);
        setClip(null);
        setCursor(parsed.at);
        setPlayWall(null);
      } else {
        setJumpAt(null);
        if (parsed.range) {
          setRange(parsed.range);
          setCursor(parsed.range.from);
          setPlayWall(parsed.range.from);
          setClip(null);
        } else {
          setRange(null);
          setClip(null);
          setCursor(null);
          setPlayWall(null);
        }
      }
    };
    apply();
    window.addEventListener("popstate", apply);
    window.addEventListener("hashchange", apply);
    return () => {
      window.removeEventListener("popstate", apply);
      window.removeEventListener("hashchange", apply);
    };
  }, [cameras, locationKey]);

  // A selected range is validated once the day's recordings are loaded. A
  // link or range picked while loading starts when the data arrives.
  useEffect(() => {
    if (!dataReady || !range || clip || !recList) return;
    const span = clampSpan(range);
    if (overlaps(recList, span.from, span.to)) {
      setClip(span);
      return;
    }
    setNotice("No recordings in the selected range.");
  }, [dataReady, range, clip, recList]);

  const clearNext = () => {
    setNextAfter(undefined);
    setNextChecked(false);
  };

  // A link from Events or Review (#/playback?camera=&day=&at=) opens the
  // recording covering that time once the day's recordings arrive. Every
  // history entry carrying `at=` bumps jumpSeq, so Back/Forward re-resolves
  // even when the instant itself is unchanged.
  useEffect(() => {
    if (!dataReady || jumpAt == null || jumpedRef.current || !camera) return;
    const jumpDay = dayKey(jumpAt, timezone);
    if (jumpDay !== dayStr) {
      // An `at=` outside `day=` (for example an older midnight Events link)
      // is never ignored: follow the day the instant belongs to, then resolve
      // there once its recordings load.
      skipPushRef.current = true;
      setDay(dayjs(jumpDay));
      setFilter("all");
      setRange(null);
      setClip(null);
      setPlayWall(null);
      setCursor(jumpAt);
      setNextAfter(undefined);
      setNextChecked(false);
      return;
    }
    if (recList === undefined) {
      if (recordings.error) {
        setRange(null);
        setClip(null);
        setPlayWall(null);
        setNotice("The recordings could not be read.");
      }
      return;
    }
    jumpedRef.current = true;
    setScrub(null);
    setCursor(jumpAt);
    const rec = recordingAt(recList, jumpAt);
    const recEnd = rec ? recordingEnd(rec) : 0;
    if (!rec || recEnd - jumpAt < 1) {
      setRange(null);
      setClip(null);
      setPlayWall(null);
      setNotice(`No recording at ${timeOf(jumpAt, clock)}.`);
      return;
    }
    const start = Math.max(rec.start_time, Math.min(jumpAt, recEnd - 1));
    setPinned(null);
    setPlayWall(start);
    setRange({ from: start, to: recEnd });
    setClip(clampSpan({ from: start, to: recEnd }));
    setPlayback({ playing: false, ended: false });
    clearNext();
    setNotice(undefined);
  }, [dataReady, jumpAt, jumpSeq, recList, camera, dayStr, timezone, clock, recordings.error]);

  const reset = () => {
    setJumpAt(null);
    setRange(null);
    setClip(null);
    setCursor(null);
    setPlayWall(null);
    setNotice(undefined);
    setScrub(null);
    setPendingNow(null);
    setPinned(null);
    setPlayback({ playing: false, ended: false });
    clearNext();
  };

  const pickCamera = (name: string) => {
    setCamera(name);
    setFilter("all");
    reset();
  };

  const pickDay = (d: Dayjs | null) => {
    if (!d) return;
    if (d.format(DAY) > todayStr) return; // no future days in the configured timezone
    setDay(d);
    setFilter("all");
    reset();
  };

  const shiftDay = (n: number) => {
    const target = day.add(n, "day");
    if (target.format(DAY) > todayStr) return;
    pickDay(target);
  };

  const goToday = () => pickDay(dayjs(todayStr));

  const resolveNow = useCallback(
    (at: number, list: Recording[]) => {
      setJumpAt(null);
      setNotice(undefined);
      setCursor(at);
      const rec = recordingAt(list, at);
      if (rec) {
        const r = { from: Math.max(rec.start_time, at - 300), to: Math.min(recordingEnd(rec), at) };
        if (r.to - r.from >= 1) {
          setRange(r);
          setClip(r);
          setPlayWall(r.from);
          setPlayback({ playing: false, ended: false });
          setNextAfter(undefined);
          setNextChecked(false);
          return;
        }
      }
      setRange(null);
      setClip(null);
      setPlayWall(null);
      setNotice(`No recording at ${timeOf(at, clock)}.`);
    },
    [clock],
  );

  const goNow = () => {
    const at = Math.floor(Date.now() / 1000);
    const targetDay = dayKey(at, timezone);
    setJumpAt(null);
    setFilter("all");
    setNotice(undefined);
    setScrub(null);
    setPinned(null);
    setPlayback({ playing: false, ended: false });
    clearNext();
    if (targetDay !== dayStr) {
      // "Now" belongs to the configured timezone's calendar day, not the day
      // currently on screen: move there and resolve once its recordings load.
      setDay(dayjs(targetDay));
      setRange(null);
      setClip(null);
      setCursor(at);
      setPlayWall(null);
      setPendingNow(at);
      return;
    }
    if (recList === undefined) {
      if (!recordings.error) setNotice("Recordings are still loading.");
      setPendingNow(at);
      return;
    }
    setPendingNow(null);
    resolveNow(at, recList);
  };

  // Resolve Now once the recordings of its (configured-timezone) day arrive.
  useEffect(() => {
    if (!dataReady || pendingNow == null) return;
    if (dayKey(pendingNow, timezone) !== dayStr) return;
    if (recList === undefined) {
      if (recordings.error) {
        setPendingNow(null);
        setNotice("The recordings could not be read.");
      }
      return;
    }
    const at = pendingNow;
    setPendingNow(null);
    resolveNow(at, recList);
  }, [dataReady, pendingNow, recList, recordings.error, dayStr, timezone, resolveNow]);

  const clearSelection = () => {
    setJumpAt(null);
    setRange(null);
    setClip(null);
    setNotice(undefined);
    setScrub(null);
    setPlayWall(null);
    setPinned(null);
    setPlayback({ playing: false, ended: false });
    clearNext();
  };

  const selectRange = (input: PlaybackRange) => {
    setJumpAt(null);
    const ordered = snapRange(input.from, input.to);
    const span = clampSpan(ordered);
    setNotice(undefined);
    setPinned(null);
    setRange(ordered);
    setCursor(ordered.from);
    setPlayWall(ordered.from);
    setPlayback({ playing: false, ended: false });
    clearNext();
    if (recList && !overlaps(recList, span.from, span.to)) {
      setClip(null);
      setNotice("No recordings in the selected range.");
      return;
    }
    setClip(recList ? span : null);
  };

  const playRecording = (r: Recording) => {
    setJumpAt(null);
    const start = r.start_time;
    const end = recordingEnd(r);
    const recDay = dayKey(start, timezone);
    if (recDay !== dayStr) {
      // A next recording can be on a later day: follow it there.
      setDay(dayjs(recDay));
      setFilter("all");
    }
    setPinned(recDay !== dayStr ? [r] : null);
    setRange({ from: start, to: end });
    setCursor(start);
    setPlayWall(start);
    setNotice(undefined);
    setScrub(null);
    setPendingNow(null);
    setPlayback({ playing: false, ended: false });
    clearNext();
    setClip(clampSpan({ from: start, to: end }));
  };

  const pickRangePicker = (v: RangePickerValue) => {
    if (!v || !v[0] || !v[1]) {
      clearSelection();
      return;
    }
    const asWall = (t: Dayjs) => ({
      hour: t.hour(),
      minute: t.minute(),
      second: t.second(),
      millisecond: t.millisecond(),
    });
    const picked = pickerRange(from, before, spans, asWall(v[0]), asWall(v[1]));
    if (!picked.range) {
      setNotice(picked.error);
      return;
    }
    selectRange(picked.range);
  };

  const onTimelineSeek = (t: number) => {
    setJumpAt(null);
    setScrub(null);
    if (clip && playerRef.current?.seekToWall(t)) {
      setNotice(undefined);
      setPlayWall(t);
      return;
    }
    if (recList === undefined) {
      // The day's recordings are still loading: do not start a clip that may not exist.
      setNotice(recordings.error ? "The recordings could not be read." : "Recordings are still loading.");
      return;
    }
    const rec = recordingAt(recList, t);
    if (rec) {
      const end = recordingEnd(rec);
      if (end - t >= 1) {
        setNotice(undefined);
        setPinned(null);
        setRange({ from: t, to: end });
        setCursor(t);
        setPlayWall(t);
        setPlayback({ playing: false, ended: false });
        clearNext();
        setClip(clampSpan({ from: t, to: end }));
        return;
      }
    }
    // Empty time (or a boundary with less than a second left): stop any old
    // clip so it cannot keep playing or snap the cursor back, and leave the
    // cursor where it was clicked.
    setClip(null);
    setRange(null);
    setPinned(null);
    setCursor(t);
    setPlayWall(null);
    setPlayback({ playing: false, ended: false });
    clearNext();
    setNotice(`No recording at ${timeOf(t, clock)}.`);
  };

  const onTimelineMoveCursor = (t: number) => {
    setNotice(undefined);
    setCursor(t);
  };

  const onScrubbing = useCallback((active: boolean, t: number | null) => {
    setScrub(active && t != null ? t : null);
  }, []);

  // Clicking an event span on the timeline plays that event's range: from its
  // start to its end when known, or to the end of the recording when ongoing.
  const playTimelineEvent = (event: TimelineEvent) => {
    setJumpAt(null);
    setScrub(null);
    if (recList === undefined) {
      setNotice(recordings.error ? "The recordings could not be read." : "Recordings are still loading.");
      return;
    }
    const rec = recordingAt(recList, event.start_time);
    if (!rec || recordingEnd(rec) - event.start_time < 1) {
      onTimelineSeek(event.start_time);
      return;
    }
    setNotice(undefined);
    const recEnd = recordingEnd(rec);
    const start = Math.max(rec.start_time, event.start_time);
    const rawEnd = event.end_time != null ? Math.min(recEnd, Math.max(event.end_time, start + 1)) : recEnd;
    const end = rawEnd - start >= 1 ? rawEnd : recEnd;
    if (end - start < 1) {
      onTimelineSeek(event.start_time);
      return;
    }
    setPinned(null);
    setCursor(start);
    setPlayWall(start);
    setRange({ from: start, to: end });
    setPlayback({ playing: false, ended: false });
    clearNext();
    setClip(clampSpan({ from: start, to: Math.min(end, start + 25 * 3600) }));
  };

  const pickHour = (index: number) => {
    setJumpAt(null);
    const span = spans[index];
    if (!span) return;
    if (summary === undefined) {
      setNotice(summaryError ? "The hour summary is unavailable." : "The hours are still loading.");
      return;
    }
    const info = hours.find((h) => h.hour === span.key);
    if (info && info.duration > 0) {
      selectRange({ from: span.from, to: span.to });
    } else {
      setRange(null);
      setClip(null);
      setPinned(null);
      setCursor(span.from);
      setPlayWall(null);
      setPlayback({ playing: false, ended: false });
      clearNext();
      setNotice(`No recordings in ${hourOf(span.from, clock)}–${hourOf(span.to, clock)}.`);
    }
  };

  const onPlayerTime = useCallback((wall: number) => {
    setPlayWall(wall);
    setCursor((prev) => (prev === wall ? prev : wall));
  }, []);

  const onPlaybackChange = useCallback((state: { playing: boolean; ended: boolean }) => {
    setPlayback((prev) => (prev.playing === state.playing && prev.ended === state.ended ? prev : state));
  }, []);

  // The row marked Playing follows the recording the player is actually in,
  // across gaps and multi-recording ranges, and clears when the clip ends.
  const activeRecordingId = useMemo(() => {
    if (!clip || playback.ended) return undefined;
    const list = playerRecordings ?? recList;
    if (!list || list.length === 0) return undefined;
    const wall = playWall != null && playWall >= clip.from - 1 && playWall <= clip.to + 1 ? playWall : clip.from;
    const rec = recordingAt(list, wall);
    if (rec) return rec.id;
    const upcoming = list
      .filter((r) => r.start_time > wall && r.start_time < clip.to)
      .sort((a, b) => a.start_time - b.start_time)[0];
    return upcoming?.id;
  }, [clip, playback.ended, playerRecordings, recList, playWall]);

  // When a clip ends, look for the next recording: first in the loaded day,
  // then across the following days, so Next works past midnight too.
  useEffect(() => {
    if (!playback.ended || !clip || !camera) return;
    if (nextChecked) return;
    const local = recList ? nextRecording(recList, clip.to) : undefined;
    if (local) {
      setNextAfter(local);
      setNextChecked(true);
      return;
    }
    let alive = true;
    const after = clip.to;
    const limit = after + 48 * 3600;
    api<Recording[]>(`/api/${encodeURIComponent(camera)}/recordings?after=${after}&before=${limit}`)
      .then((list) => {
        if (!alive) return;
        const found = [...list]
          .filter((r) => r.start_time > after)
          .sort((a, b) => a.start_time - b.start_time)[0];
        setNextAfter(found ?? null);
        setNextChecked(true);
      })
      .catch(() => {
        if (!alive) return;
        setNextAfter(null);
        setNextChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [playback.ended, clip, camera, recList, nextChecked]);

  if (camerasError) {
    return (
      <Alert
        type="error"
        showIcon
        title="The cameras cannot be read"
        description={camerasError}
        action={
          <Button size="small" onClick={reloadCameras}>
            Try again
          </Button>
        }
      />
    );
  }
  if (!dataReady) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (!cameras) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (cameras.length === 0) return <Empty description="No cameras in the pool." />;

  const rangeFormat = clock.hour12 ? "hh:mm:ss A" : "HH:mm:ss";
  const timelineLoading = recordings.loading || motionLoading || eventsLoading;

  return (
    <Flex vertical gap={16}>
      <Card size="small">
        <Flex vertical gap={12}>
          <Flex gap={12} wrap align="flex-end">
            <Field label="Camera" style={{ flex: "0 1 190px", minWidth: 150 }}>
              <Select
                aria-label="Camera"
                style={{ width: "100%" }}
                placeholder="Camera"
                value={camera}
                onChange={pickCamera}
                showSearch
                optionFilterProp="label"
                options={cameras.map((c) => ({ value: c.name, label: c.name }))}
              />
            </Field>
            <Field label="Day">
              <Flex gap={4} align="center">
                <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => shiftDay(-1)} />
                <DatePicker
                  aria-label="Pick a day"
                  allowClear={false}
                  value={day}
                  disabledDate={(d) => d.format(DAY) > todayStr}
                  onChange={(d) => pickDay(d)}
                  style={{ width: 148 }}
                  cellRender={(current, info) => {
                    if (info.type !== "date") return info.originNode;
                    const key = (current as Dayjs).format(DAY);
                    const hasRecordings = !!days[key];
                    const eventCount = eventDays[key] ?? 0;
                    if (!hasRecordings && eventCount === 0) return info.originNode;
                    return (
                      <span style={{ position: "relative", display: "inline-block" }}>
                        {info.originNode}
                        {hasRecordings && (
                          <span
                            aria-hidden
                            data-marker="recording"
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
                        {eventCount > 0 && (
                          <span
                            aria-hidden
                            data-marker="event"
                            title={`${eventCount} ${eventCount === 1 ? "event" : "events"}`}
                            style={{
                              position: "absolute",
                              right: -1,
                              top: -1,
                              width: 5,
                              height: 5,
                              borderRadius: "50%",
                              background: token.colorError,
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
                  onClick={() => shiftDay(1)}
                  disabled={isToday}
                />
              </Flex>
            </Field>
            <Space size={4} wrap>
              <Button onClick={goToday} disabled={isToday}>
                Today
              </Button>
              <Tooltip title="Go to today at the current time">
                <Button icon={<ClockCircleOutlined />} onClick={goNow}>
                  Now
                </Button>
              </Tooltip>
            </Space>
            <Field label="Range (same day, plays at most 25 hours)" style={{ flex: "1 1 250px", minWidth: 210 }}>
              <TimePicker.RangePicker
                style={{ width: "100%" }}
                value={rangePickerValue}
                onChange={pickRangePicker}
                format={rangeFormat}
                use12Hours={clock.hour12}
                order={false}
              />
            </Field>
          </Flex>

          {(daysError || eventDaysError) && (
            <Alert
              type="warning"
              showIcon
              title="Calendar markers could not be read"
              description={daysError || eventDaysError}
              action={
                <Button
                  size="small"
                  onClick={() => {
                    if (daysError) daysReload();
                    if (eventDaysError) eventDaysReload();
                  }}
                >
                  Try again
                </Button>
              }
            />
          )}

          <div>
            <Flex justify="space-between" align="center" wrap gap={8} style={{ marginBottom: 6 }}>
              <Space size={8} wrap>
                <Typography.Text strong>Hours</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                  {hoursText}
                </Typography.Text>
              </Space>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {day.format("dddd, MMMM D, YYYY")}
              </Typography.Text>
            </Flex>
            {summaryError && (
              <Alert
                type={summary === undefined ? "error" : "warning"}
                showIcon
                title={
                  summary === undefined
                    ? "The hour summary cannot be read"
                    : "The hour summary may be out of date"
                }
                description={summaryError}
                action={
                  <Button size="small" onClick={summaryReload}>
                    Try again
                  </Button>
                }
                style={{ marginBottom: 8 }}
              />
            )}
            <PlaybackHours
              hours={hours}
              spans={spans}
              clock={clock}
              timezone={timezone}
              selectedHour={selectedHour}
              onPick={pickHour}
              loading={summaryLoading}
            />
          </div>
        </Flex>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={14}>
          <Flex vertical gap={16}>
            <Card
              size="small"
              title="Player"
              extra={
                clip && camera ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {camera} · {rangeLabel(clip.from, clip.to, clock)}
                  </Typography.Text>
                ) : undefined
              }
            >
              <PlaybackPlayer
                ref={playerRef}
                camera={camera ?? ""}
                clip={clip}
                playlist={playlist}
                recordings={playerRecordings}
                clock={clock}
                nextAfter={nextAfter}
                nextChecked={nextChecked}
                scrubTarget={scrub}
                onTime={onPlayerTime}
                onPlayNext={playRecording}
                onPlaybackChange={onPlaybackChange}
              />
            </Card>

            <Card size="small" title="Timeline">
              <PlaybackTimeline
                from={from}
                before={before}
                recordings={recList ?? []}
                motion={motion}
                events={events}
                cursor={cursor}
                selection={range}
                clock={clock}
                onSeek={onTimelineSeek}
                onMoveCursor={onTimelineMoveCursor}
                onScrubbing={onScrubbing}
                onSelectRange={selectRange}
                onClearSelection={clearSelection}
                onEventActivate={playTimelineEvent}
                loading={timelineLoading}
                emptyMessage="No motion or events on this day."
              />
              {(motionError || eventsError) && (
                <Alert
                  type="warning"
                  showIcon
                  title="Some timeline data could not be read"
                  description={[motionError, eventsError].filter(Boolean).join(" · ")}
                  action={
                    <Button
                      size="small"
                      onClick={() => {
                        if (motionError) motionReload();
                        if (eventsError) eventsReload();
                      }}
                    >
                      Try again
                    </Button>
                  }
                  style={{ marginTop: 8 }}
                />
              )}
              {eventsTruncated && (
                <Typography.Text type="secondary" style={{ display: "block", fontSize: 12, marginTop: 8 }}>
                  Showing the newest {events.length} events kept by the node for this day.
                </Typography.Text>
              )}
              {notice && (
                <Alert
                  type="info"
                  showIcon
                  title={notice}
                  closable
                  onClose={() => setNotice(undefined)}
                  style={{ marginTop: 8 }}
                />
              )}
            </Card>
          </Flex>
        </Col>

        <Col xs={24} xl={10}>
          {camera ? (
            <RecordingsCard
              key={`${camera}-${dayStr}`}
              camera={camera}
              day={day}
              selected={activeRecordingId}
              filter={filter}
              clock={clock}
              onFilterChange={setFilter}
              onPlay={playRecording}
              recordings={recordings.data}
              error={recordings.error}
              loading={recordings.loading}
              onReload={reload}
            />
          ) : (
            <Card size="small" title="Recordings">
              <Empty description="Pick a camera." />
            </Card>
          )}
        </Col>
      </Row>
    </Flex>
  );
}
