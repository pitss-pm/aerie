// Playback page: watch a camera's recordings for a day, one recording or a
// time range at a time, through the HLS player.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Row,
  Select,
  Skeleton,
  Space,
  Spin,
  Table,
  Tag,
  TimePicker,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";
import { api } from "../api";
import type { Camera } from "../types";
import { clock, count, size } from "../lib/format";
import { usePolling } from "../hooks/usePolling";
import { useHlsPlayer } from "../hooks/useHlsPlayer";

// Recording is one entry of /api/{camera}/recordings. segment_size is MiB.
type Recording = {
  id: string;
  start_time: number;
  end_time: number;
  duration: number;
  segment_size: number;
  motion: number;
  objects: number;
};

type Range = [Dayjs | null, Dayjs | null] | null;

// MAX_SPAN is the longest range one playlist covers.
const MAX_SPAN = 25 * 3600;

// length shows a duration in seconds as hours, minutes and seconds.
function length(s: number) {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${sec}s` : `${sec}s`;
}

// Field puts a visible name above one control.
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
      {children}
    </label>
  );
}

// RecordingsCard lists one camera's recordings for one day and plays the one
// that is picked. It is keyed by camera and day, so it starts fresh when they
// change instead of showing the last selection's list.
function RecordingsCard({
  camera,
  day,
  selected,
  onPlay,
}: {
  camera: string;
  day: Dayjs;
  selected?: string;
  onPlay: (r: Recording) => void;
}) {
  const { token } = theme.useToken();
  const load = useCallback(() => {
    const after = day.startOf("day").unix();
    const before = day.add(1, "day").unix();
    return api<Recording[]>(`/api/${encodeURIComponent(camera)}/recordings?after=${after}&before=${before}`);
  }, [camera, day]);
  const { data: recordings, error, loading } = usePolling(load, 30000);

  const totals = useMemo(
    () =>
      (recordings ?? []).reduce(
        (a, r) => ({
          duration: a.duration + r.duration,
          bytes: a.bytes + r.segment_size * 1024 * 1024,
          motion: a.motion + (r.motion > 0 ? 1 : 0),
        }),
        { duration: 0, bytes: 0, motion: 0 },
      ),
    [recordings],
  );

  const columns: ColumnsType<Recording> = [
    {
      title: "Start",
      dataIndex: "start_time",
      render: (t: number) => clock(t),
      sorter: (a, b) => a.start_time - b.start_time,
      defaultSortOrder: "descend",
    },
    { title: "Length", dataIndex: "duration", render: (d: number) => length(d) },
    { title: "Size", dataIndex: "segment_size", render: (m: number) => size(m * 1024 * 1024) },
    {
      title: "Motion",
      dataIndex: "motion",
      render: (m: number) => (m > 0 ? <Tag color="orange">{m}</Tag> : <Tag>none</Tag>),
    },
    {
      title: "",
      key: "play",
      width: 72,
      render: (_: unknown, r: Recording) => (
        <Button
          type="link"
          size="small"
          aria-label={`Play the recording at ${clock(r.start_time)}`}
          onClick={(e) => {
            e.stopPropagation();
            onPlay(r);
          }}
        >
          Play
        </Button>
      ),
    },
  ];

  return (
    <Card size="small" title="Recordings">
      {error ? (
        <Alert type="error" showIcon message="The recordings cannot be read" description={error} />
      ) : recordings && recordings.length === 0 ? (
        <Empty description={<Typography.Text type="secondary">No recordings for {camera} on this day.</Typography.Text>} />
      ) : (
        <>
          {recordings && recordings.length > 0 && (
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              {count(recordings.length, "recording")} · {length(totals.duration)} · {size(totals.bytes)}
              {totals.motion > 0 && ` · ${totals.motion} with motion`}
            </Typography.Paragraph>
          )}
          <Table<Recording>
            rowKey="id"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={recordings ?? []}
            scroll={{ x: 560 }}
            pagination={recordings && recordings.length > 20 ? { pageSize: 20 } : false}
            onRow={(r) => ({
              onClick: () => onPlay(r),
              style: { cursor: "pointer", background: r.id === selected ? token.colorPrimaryBg : undefined },
            })}
          />
        </>
      )}
    </Card>
  );
}

export default function Playback() {
  const { token } = theme.useToken();
  const [camera, setCamera] = useState<string>();
  const [day, setDay] = useState<Dayjs>(() => dayjs());
  const [range, setRange] = useState<Range>(null);
  const [clip, setClip] = useState<{ from: number; to: number } | null>(null);
  const [selected, setSelected] = useState<string>();

  const loadCameras = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const { data: cameras, error: camerasError } = usePolling(loadCameras, 30000);

  useEffect(() => {
    if (!camera && cameras && cameras.length > 0) setCamera(cameras[0].name);
  }, [camera, cameras]);

  const playlist = useMemo(
    () =>
      clip && camera
        ? `/vod/${encodeURIComponent(camera)}/start/${clip.from.toFixed(3)}/end/${clip.to.toFixed(3)}/master.m3u8`
        : null,
    [camera, clip],
  );
  const player = useHlsPlayer(playlist);

  const pickCamera = (name: string | undefined) => {
    setCamera(name);
    setRange(null);
    setClip(null);
    setSelected(undefined);
  };

  const pickDay = (d: Dayjs | null) => {
    if (!d) return;
    setDay(d);
    setRange(null);
    setClip(null);
    setSelected(undefined);
  };

  const playRecording = (r: Recording) => {
    const end = r.end_time > r.start_time ? r.end_time : r.start_time + r.duration;
    setRange(null);
    setSelected(r.id);
    setClip({ from: r.start_time, to: Math.min(end, r.start_time + MAX_SPAN) });
  };

  const pickRange = (v: Range) => {
    if (!v || !v[0] || !v[1]) {
      setRange(null);
      return;
    }
    setRange([v[0], v[1]]);
    setSelected(undefined);
    const at = (t: Dayjs) =>
      day
        .startOf("day")
        .add(t.hour(), "hour")
        .add(t.minute(), "minute")
        .add(t.second(), "second");
    const start = at(v[0]);
    let end = at(v[1]);
    if (!end.isAfter(start)) end = end.add(1, "day");
    setClip({ from: start.unix(), to: Math.min(end.unix(), start.unix() + MAX_SPAN) });
  };

  if (camerasError) return <Alert type="error" showIcon message="The cameras cannot be read" description={camerasError} />;
  if (!cameras) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (cameras.length === 0) return <Empty description="No cameras in the pool." />;

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Card size="small">
        <Row gutter={[12, 12]}>
          <Col xs={24} sm={12} lg={6}>
            <Field label="Camera">
              <Select
                style={{ width: "100%" }}
                placeholder="Camera"
                value={camera}
                onChange={pickCamera}
                showSearch
                optionFilterProp="label"
                options={cameras.map((c) => ({ value: c.name, label: c.name }))}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <Field label="Day">
              <DatePicker style={{ width: "100%" }} value={day} allowClear={false} onChange={pickDay} />
            </Field>
          </Col>
          <Col xs={24} lg={12}>
            <Field label="Range (optional, plays at most 25 hours)">
              <TimePicker.RangePicker style={{ width: "100%" }} value={range} onChange={pickRange} format="HH:mm:ss" />
            </Field>
          </Col>
        </Row>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={10}>
          {camera ? (
            <RecordingsCard key={`${camera}-${day.unix()}`} camera={camera} day={day} selected={selected} onPlay={playRecording} />
          ) : (
            <Card size="small" title="Recordings">
              <Empty description="Pick a camera." />
            </Card>
          )}
        </Col>

        <Col xs={24} xl={14}>
          <Card
            size="small"
            title="Player"
            extra={clip && <Typography.Text type="secondary">{clock(clip.from)} – {clock(clip.to)}</Typography.Text>}
          >
            {player.error && (
              <Alert type="error" showIcon message="The recording cannot be played" description={player.error} style={{ marginBottom: 12 }} />
            )}
            <div style={{ position: "relative" }}>
              <video
                ref={player.videoRef}
                aria-label="Recorded video"
                controls
                playsInline
                style={{ width: "100%", aspectRatio: "16/9", background: "#000", borderRadius: 8, display: "block" }}
              />
              {!playlist && (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "grid",
                    placeItems: "center",
                    background: token.colorBgContainer,
                    opacity: 0.94,
                    borderRadius: 8,
                  }}
                >
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Pick a recording or a range to watch." />
                </div>
              )}
              {playlist && player.state === "loading" && (
                <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}>
                  <Spin size="large" />
                </div>
              )}
            </div>
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
