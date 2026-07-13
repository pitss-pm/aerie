// Playback page: watch a camera's recordings for a day, one recording or a
// time range at a time, with a day overview, hour strip and 24 hour timeline.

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
import { api } from "../api";
import type { Camera } from "../types";
import { clock, count, size } from "../lib/format";
import { usePolling } from "../hooks/usePolling";
import { usePlaybackDay } from "../hooks/usePlaybackDay";
import {
  DAY,
  clampSpan,
  filterRecordings,
  hourOf,
  hourRange,
  length,
  overlaps,
  rangeLabel,
  recordingAt,
  recordingEnd,
  snapRange,
  summaryForDay,
  summaryTotals,
  timeOf,
  totals,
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
  const t = useMemo(() => totals(all), [all]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
  const currentPage = Math.min(page, pageCount);

  const columns: ColumnsType<Recording> = [
    {
      title: "Start",
      dataIndex: "start_time",
      key: "start_time",
      render: (v: number) => <span title={clock(v)}>{timeOf(v)}</span>,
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
        return (
          <Button
            type="link"
            size="small"
            icon={<PlayCircleOutlined />}
            aria-label={
              active
                ? `Playing the recording at ${timeOf(r.start_time)}`
                : `Play the recording at ${timeOf(r.start_time)}`
            }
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
              {count(recordings.length, "recording")} · {length(t.duration)} · {size(t.bytes)}
              {t.motion > 0 && ` · ${t.motion} with motion`}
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

type PlaybackJump = { camera?: string; day?: string; at?: number };

// playbackJumpFromHash reads the optional deep link from Events:
// #/playback?camera=front&day=2026-12-22&at=1700000000
function playbackJumpFromHash(): PlaybackJump {
  if (typeof window === "undefined") return {};
  const hash = window.location.hash;
  const i = hash.indexOf("?");
  if (i === -1) return {};
  const p = new URLSearchParams(hash.slice(i + 1));
  const dayRaw = p.get("day");
  const day = dayRaw && /^\d{4}-\d{2}-\d{2}$/.test(dayRaw) && dayjs(dayRaw).isValid() ? dayRaw : undefined;
  const atRaw = p.get("at");
  const atNum = Number(atRaw);
  const at = atRaw !== null && Number.isFinite(atNum) && atNum > 0 ? atNum : undefined;
  return { camera: p.get("camera") || undefined, day, at };
}

export default function Playback() {
  const { token } = theme.useToken();
  const jump = useRef<PlaybackJump | null>(null);
  if (jump.current === null) jump.current = playbackJumpFromHash();
  const [camera, setCamera] = useState<string | undefined>(jump.current.camera);
  const [day, setDay] = useState<Dayjs>(() => (jump.current?.day ? dayjs(jump.current.day) : dayjs()));
  const jumpAt = jump.current.at;
  const jumped = useRef(false);
  const [range, setRange] = useState<PlaybackRange | null>(null);
  const [clip, setClip] = useState<PlaybackRange | null>(null);
  const [selected, setSelected] = useState<string>();
  const [cursor, setCursor] = useState<number | null>(null);
  const [notice, setNotice] = useState<string>();
  const [filter, setFilter] = useState<RecordingFilter>("all");
  const playerRef = useRef<PlaybackPlayerHandle>(null);

  const loadCameras = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const { data: cameras, error: camerasError } = usePolling(loadCameras, 30000);

  useEffect(() => {
    if (!cameras || cameras.length === 0) return;
    if (!camera || !cameras.some((c) => c.name === camera)) setCamera(cameras[0].name);
  }, [camera, cameras]);

  const dayStr = day.format(DAY);
  const data = usePlaybackDay(camera, dayStr);
  const { from, before, recordings, summary, summaryError, days, motion, events, reload } = data;
  const recList = recordings.data;

  // A jump from Events opens the named camera and day and seeks to the event's
  // start once that day's recordings arrive.
  useEffect(() => {
    if (jumpAt === undefined || jumped.current || !camera || recList === undefined) return;
    jumped.current = true;
    const rec = recordingAt(recList, jumpAt);
    setCursor(jumpAt);
    if (!rec) {
      setNotice(`No recording at ${timeOf(jumpAt)}.`);
      return;
    }
    const recEnd = recordingEnd(rec);
    const start = Math.max(rec.start_time, Math.min(jumpAt, recEnd));
    setSelected(rec.id);
    setRange({ from: start, to: recEnd });
    setClip(clampSpan({ from: start, to: recEnd }));
    setNotice(undefined);
    // Only the first loaded recording list is used.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, recList]);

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
    for (let h = 0; h < 24; h++) {
      const r = hourRange(dayStr, h);
      if (range.from === r.from && range.to === r.to) return h;
    }
    return null;
  }, [range, dayStr]);

  const rangePickerValue: RangePickerValue = range
    ? [dayjs.unix(range.from), dayjs.unix(range.to)]
    : null;

  const reset = () => {
    setRange(null);
    setClip(null);
    setSelected(undefined);
    setCursor(null);
    setNotice(undefined);
  };

  const pickCamera = (name: string) => {
    setCamera(name);
    setFilter("all");
    reset();
  };

  const pickDay = (d: Dayjs | null) => {
    if (!d) return;
    setDay(d);
    setFilter("all");
    reset();
  };

  const shiftDay = (n: number) => pickDay(day.add(n, "day"));

  const goToday = () => pickDay(dayjs());

  const goNow = () => {
    const now = dayjs();
    const at = now.unix();
    const sameDay = now.format(DAY) === dayStr;
    setDay(now);
    setFilter("all");
    setSelected(undefined);
    setNotice(undefined);
    setCursor(at);
    const list = sameDay ? recList : undefined;
    const rec = list ? recordingAt(list, at) : undefined;
    if (rec) {
      const r = { from: Math.max(rec.start_time, at - 300), to: Math.min(recordingEnd(rec), at) };
      if (r.to - r.from >= 1) {
        setRange(r);
        setClip(r);
        return;
      }
    }
    setRange(null);
    setClip(null);
    if (list) setNotice(`No recording at ${timeOf(at)}.`);
  };

  const clearSelection = () => {
    setRange(null);
    setClip(null);
    setSelected(undefined);
    setNotice(undefined);
  };

  const selectRange = (input: PlaybackRange) => {
    const ordered = snapRange(input.from, input.to);
    const span = clampSpan(ordered);
    setSelected(undefined);
    setNotice(undefined);
    setRange(ordered);
    setCursor(ordered.from);
    if (recList && !overlaps(recList, span.from, span.to)) {
      setClip(null);
      setNotice("No recordings in the selected range.");
      return;
    }
    setClip(span);
  };

  const playRecording = (r: Recording) => {
    const start = r.start_time;
    const end = recordingEnd(r);
    setRange({ from: start, to: end });
    setSelected(r.id);
    setCursor(start);
    setNotice(undefined);
    setClip(clampSpan({ from: start, to: end }));
  };

  const pickRangePicker = (v: RangePickerValue) => {
    if (!v || !v[0] || !v[1]) {
      clearSelection();
      return;
    }
    const at = (t: Dayjs) =>
      day
        .startOf("day")
        .add(t.hour(), "hour")
        .add(t.minute(), "minute")
        .add(t.second(), "second");
    const start = at(v[0]);
    let end = at(v[1]);
    if (!end.isAfter(start)) end = end.add(1, "day");
    selectRange({ from: start.unix(), to: end.unix() });
  };

  const onTimelineSeek = (t: number) => {
    setNotice(undefined);
    setCursor(t);
    if (clip && playerRef.current?.seekToWall(t)) return;
    const rec = recList ? recordingAt(recList, t) : undefined;
    if (rec) {
      const end = recordingEnd(rec);
      setSelected(rec.id);
      setRange({ from: t, to: end });
      setClip(clampSpan({ from: t, to: end }));
      return;
    }
    if (!recList) {
      // The day's recordings are still loading: play from here to the day's end.
      setSelected(undefined);
      const span = clampSpan({ from: t, to: before });
      setRange(span);
      setClip(span);
      return;
    }
    setNotice(`No recording at ${timeOf(t)}.`);
  };

  const onTimelineMoveCursor = (t: number) => {
    setNotice(undefined);
    setCursor(t);
  };

  // Clicking an event span on the timeline plays that event's range: from its
  // start to its end when known, or to the end of the recording when ongoing.
  const playTimelineEvent = (event: TimelineEvent) => {
    setNotice(undefined);
    const rec = recList ? recordingAt(recList, event.start_time) : undefined;
    if (!rec) {
      onTimelineSeek(event.start_time);
      return;
    }
    const recEnd = recordingEnd(rec);
    const start = event.start_time;
    const rawEnd = event.end_time != null ? Math.min(recEnd, Math.max(event.end_time, start + 1)) : recEnd;
    const end = rawEnd > start ? rawEnd : recEnd;
    setSelected(rec.id);
    setCursor(start);
    setRange({ from: start, to: end });
    setClip(clampSpan({ from: start, to: Math.min(end, start + 25 * 3600) }));
  };

  const pickHour = (hour: number) => {
    const r = hourRange(dayStr, hour);
    const info = hours.find((h) => h.hour === String(hour).padStart(2, "0"));
    if (info && info.duration > 0) {
      selectRange(r);
    } else {
      setRange(null);
      setClip(null);
      setSelected(undefined);
      setCursor(r.from);
      setNotice(`No recordings in ${hourOf(r.from)}–${hourOf(r.to)}.`);
    }
  };

  const onPlayerTime = useCallback((wall: number) => {
    setCursor((prev) => (prev === wall ? prev : wall));
  }, []);

  if (camerasError) return <Alert type="error" showIcon title="The cameras cannot be read" description={camerasError} />;
  if (!cameras) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (cameras.length === 0) return <Empty description="No cameras in the pool." />;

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
                  onChange={(d) => pickDay(d)}
                  style={{ width: 148 }}
                  cellRender={(current, info) => {
                    if (info.type !== "date") return info.originNode;
                    if (!days[(current as Dayjs).format(DAY)]) return info.originNode;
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
                <Button icon={<RightOutlined />} aria-label="Next day" onClick={() => shiftDay(1)} />
              </Flex>
            </Field>
            <Space size={4} wrap>
              <Button onClick={goToday} disabled={day.isSame(dayjs(), "day")}>
                Today
              </Button>
              <Tooltip title="Go to today at the current time">
                <Button icon={<ClockCircleOutlined />} onClick={goNow}>
                  Now
                </Button>
              </Tooltip>
            </Space>
            <Field label="Range (optional, plays at most 25 hours)" style={{ flex: "1 1 250px", minWidth: 210 }}>
              <TimePicker.RangePicker
                style={{ width: "100%" }}
                value={rangePickerValue}
                onChange={pickRangePicker}
                format="HH:mm:ss"
              />
            </Field>
          </Flex>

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
            <PlaybackHours hours={hours} selectedHour={selectedHour} onPick={pickHour} />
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
                    {camera} · {rangeLabel(clip.from, clip.to)}
                  </Typography.Text>
                ) : undefined
              }
            >
              <PlaybackPlayer
                ref={playerRef}
                camera={camera ?? ""}
                clip={clip}
                playlist={playlist}
                recordings={recList}
                onTime={onPlayerTime}
                onPlayNext={playRecording}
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
                onSeek={onTimelineSeek}
                onMoveCursor={onTimelineMoveCursor}
                onSelectRange={selectRange}
                onClearSelection={clearSelection}
                onEventActivate={playTimelineEvent}
                loading={recordings.loading}
                emptyMessage="No motion or events on this day."
              />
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
              selected={selected}
              filter={filter}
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
