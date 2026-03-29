// Review shows a day of activity: a motion timeline across the day, and the
// events of the day grouped by hour, each opening a drawer with its snapshot,
// clip and a delete button.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Grid,
  Image,
  Popconfirm,
  Row,
  Select,
  Skeleton,
  Space,
  Tag,
  theme,
  Tooltip,
  Typography,
} from "antd";
import { DeleteOutlined, LeftOutlined, ReloadOutlined, RightOutlined, VideoCameraOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "../api";
import type { Camera, Event } from "../types";
import { clock, count } from "../lib/format";
import { usePolling } from "../hooks/usePolling";
import { useReviewDay, type MotionBin } from "../hooks/useReviewDay";

const DAY = "YYYY-MM-DD";
// Seconds per motion bin: five minutes, so a day is a few hundred bars.
const SCALE = 300;

const percent = (v: number) => Math.round(v * 100) + "%";
const timeOf = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const hourOf = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// lasted says how long an event was, in the shortest round terms.
function lasted(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

// EventThumb is the small picture of an event, with a camera icon when the
// node kept none.
function EventThumb({ event }: { event: Event }) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        style={{
          aspectRatio: "16/9",
          display: "grid",
          placeItems: "center",
          background: token.colorFillQuaternary,
          color: token.colorTextQuaternary,
        }}
      >
        <VideoCameraOutlined style={{ fontSize: 28 }} aria-label="No picture" />
      </div>
    );
  }
  return (
    <img
      src={`/api/events/${event.id}/thumbnail.jpg`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", display: "block" }}
    />
  );
}

// Snapshot is the big picture of an event in the drawer.
function Snapshot({ event }: { event: Event }) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  if (!event.has_snapshot || failed) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No snapshot was kept for this event." />;
  }
  return (
    <Image
      src={`/api/events/${event.id}/snapshot.jpg`}
      alt={`Snapshot of ${event.label} on ${event.camera}`}
      onError={() => setFailed(true)}
      style={{ width: "100%", maxHeight: 360, objectFit: "contain", borderRadius: token.borderRadiusLG }}
    />
  );
}

// MotionTimeline draws one bar per motion bin of the day, as tall as the bin is
// busy, with the time and cameras of each bin on hover.
function MotionTimeline({ bins, from, before }: { bins: MotionBin[]; from: number; before: number }) {
  const { token } = theme.useToken();

  // The bins that saw motion, placed in every slot of the day so gaps in the
  // day line up with the hours under them.
  const slots = useMemo(() => {
    const n = Math.max(1, Math.ceil((before - from) / SCALE));
    const out = Array.from({ length: n }, (_, i) => ({ at: from + i * SCALE, motion: 0, camera: "" }));
    for (const b of bins) {
      // A recording crossing midnight can start just before the day; keep it.
      const i = Math.max(0, Math.floor((b.start_time - from) / SCALE));
      if (i < out.length) out[i] = { at: b.start_time, motion: b.motion, camera: b.camera };
    }
    return out;
  }, [bins, from, before]);

  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let t = from; t < before; t += 6 * 3600) out.push(t);
    return out;
  }, [from, before]);

  return (
    <div>
      <div
        role="img"
        aria-label={`Motion through the day in ${SCALE / 60} minute bins`}
        style={{
          display: "flex",
          alignItems: "flex-end",
          height: 96,
          paddingTop: 8,
          background: token.colorFillQuaternary,
          borderRadius: token.borderRadius,
        }}
      >
        {slots.map((s, i) => (
          <Tooltip
            key={i}
            title={
              <div>
                <div>
                  {hourOf(s.at)} – {hourOf(s.at + SCALE)}
                </div>
                <div style={{ opacity: 0.75 }}>{s.camera ? s.camera.split(",").join(", ") : "no motion"}</div>
              </div>
            }
          >
            <div style={{ flex: "1 1 0", minWidth: 0, height: "100%", display: "flex", alignItems: "flex-end" }}>
              <div
                style={{
                  width: "100%",
                  height: s.motion > 0 ? `${Math.max(s.motion, 3)}%` : 2,
                  background: s.motion > 0 ? token.colorPrimary : token.colorBorderSecondary,
                  borderRadius: token.borderRadiusSM,
                }}
              />
            </div>
          </Tooltip>
        ))}
      </div>
      <div style={{ position: "relative", height: 18, marginTop: 4 }}>
        {ticks.map((t) => {
          const left = ((t - from) / (before - from)) * 100;
          return (
            <span
              key={t}
              aria-hidden
              style={{
                position: "absolute",
                left: `${left}%`,
                transform: left > 95 ? "translateX(-100%)" : left > 0 ? "translateX(-50%)" : undefined,
                fontSize: 11,
                color: token.colorTextTertiary,
                whiteSpace: "nowrap",
              }}
            >
              {hourOf(t)}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default function Review() {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const today = dayjs().format(DAY);
  const [day, setDay] = useState(today);
  const [cameras, setCameras] = useState<string[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [selected, setSelected] = useState<Event>();
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string>();

  const loadCameras = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const cameraList = usePolling(loadCameras, 15000);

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

  const { from, before, events, motion } = useReviewDay(day, cameras, labels);

  // Labels come from the events seen so far; keeping them means a chosen label
  // stays in the list when filtering hides its events.
  const [knownLabels, setKnownLabels] = useState<string[]>([]);
  useEffect(() => {
    const list = events.data;
    if (!list) return;
    setKnownLabels((prev) => {
      const next = [...new Set([...prev, ...list.map((e) => e.label)])].sort();
      return next.length === prev.length ? prev : next;
    });
  }, [events.data]);

  // Events newest first, grouped under the hour they started in.
  const groups = useMemo(() => {
    const byHour = new Map<number, Event[]>();
    for (const e of [...(events.data ?? [])].sort((a, b) => b.start_time - a.start_time)) {
      const d = new Date(e.start_time * 1000);
      const hour = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime() / 1000);
      byHour.set(hour, [...(byHour.get(hour) ?? []), e]);
    }
    return [...byHour.entries()].sort((a, b) => b[0] - a[0]);
  }, [events.data]);

  const shift = (days: number) => setDay(dayjs(day).add(days, "day").format(DAY));
  const clearFilters = () => {
    setCameras([]);
    setLabels([]);
  };

  const remove = async () => {
    if (!selected) return;
    setDeleting(true);
    setActionError(undefined);
    try {
      await api(`/api/events/${selected.id}`, { method: "DELETE" });
      setSelected(undefined);
      events.reload();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  const filtered = cameras.length > 0 || labels.length > 0;

  return (
    <Flex vertical gap={16}>
      <Card size="small">
        <Flex gap={12} wrap justify="space-between" align="center">
          <Space wrap>
            <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => shift(-1)} />
            <DatePicker
              aria-label="Pick a day"
              allowClear={false}
              value={dayjs(day)}
              onChange={(d) => d && setDay(d.format(DAY))}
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
            <Button onClick={() => setDay(today)} disabled={day === today}>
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
        <Flex gap={12} wrap align="center" style={{ marginTop: 12 }}>
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            placeholder="All cameras"
            aria-label="Filter by camera"
            style={{ minWidth: 200 }}
            value={cameras}
            onChange={(v) => setCameras(v)}
            options={(cameraList.data ?? []).map((c) => ({ value: c.name, label: c.name }))}
          />
          <Select
            mode="multiple"
            allowClear
            maxTagCount="responsive"
            placeholder="All labels"
            aria-label="Filter by label"
            style={{ minWidth: 180 }}
            value={labels}
            onChange={(v) => setLabels(v)}
            options={knownLabels.map((l) => ({ value: l, label: l }))}
          />
          {filtered && (
            <Button type="link" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
          {cameraList.error && <Typography.Text type="warning">Cameras cannot be read: {cameraList.error}</Typography.Text>}
        </Flex>
      </Card>

      <Card size="small" title="Motion" extra={<Typography.Text type="secondary">5 minute bins</Typography.Text>}>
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
        {motion.data ? (
          motion.data.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No motion was recorded on this day." />
          ) : (
            <MotionTimeline bins={motion.data} from={from} before={before} />
          )
        ) : (
          motion.loading && <Skeleton active paragraph={{ rows: 2 }} />
        )}
      </Card>

      <div>
        <Flex justify="space-between" align="baseline" wrap gap={8} style={{ marginBottom: 12 }}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            Events
          </Typography.Title>
          {events.data && (
            <Typography.Text type="secondary">
              {count(events.data.length, "event")}
              {events.data.length >= 100 ? " (the newest 100)" : ""}
            </Typography.Text>
          )}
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
          events.data.length === 0 ? (
            <Empty description={filtered ? "No events on this day match the filters." : "No events were recorded on this day."}>
              {filtered && <Button onClick={clearFilters}>Clear filters</Button>}
            </Empty>
          ) : (
            <Flex vertical gap={16}>
              {groups.map(([hour, list]) => (
                <div key={hour} role="group" aria-label={`Events from ${hourOf(hour)}`}>
                  <Flex align="baseline" gap={8} style={{ marginBottom: 8 }}>
                    <Typography.Title level={5} style={{ margin: 0 }}>
                      {hourOf(hour)} – {hourOf(hour + 3600)}
                    </Typography.Title>
                    <Typography.Text type="secondary">{count(list.length, "event")}</Typography.Text>
                  </Flex>
                  <Row gutter={[12, 12]}>
                    {list.map((e) => (
                      <Col key={e.id} xs={24} sm={12} lg={8} xl={6}>
                        <Card
                          size="small"
                          hoverable
                          cover={<EventThumb event={e} />}
                          styles={{ body: { padding: 10 } }}
                          role="button"
                          tabIndex={0}
                          aria-label={`${e.label} on ${e.camera} at ${clock(e.start_time)}`}
                          onClick={() => setSelected(e)}
                          onKeyDown={(ev) => {
                            if (ev.key === "Enter" || ev.key === " ") {
                              ev.preventDefault();
                              setSelected(e);
                            }
                          }}
                        >
                          <Flex vertical gap={6}>
                            <Flex justify="space-between" gap={8} align="center">
                              <Typography.Text strong ellipsis>
                                {e.camera}
                              </Typography.Text>
                              <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                                {timeOf(e.start_time)}
                              </Typography.Text>
                            </Flex>
                            <Space size={4} wrap>
                              <Tag style={{ marginInlineEnd: 0 }}>{e.sub_label ? `${e.label} · ${e.sub_label}` : e.label}</Tag>
                              {e.stationary && (
                                <Tag color="gold" style={{ marginInlineEnd: 0 }}>
                                  stationary
                                </Tag>
                              )}
                            </Space>
                            <Flex justify="space-between" style={{ fontSize: 12, color: token.colorTextSecondary }}>
                              <span>{e.end_time ? lasted(e.end_time - e.start_time) : "ongoing"}</span>
                              <span>score {percent(e.top_score)}</span>
                            </Flex>
                          </Flex>
                        </Card>
                      </Col>
                    ))}
                  </Row>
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

      <Drawer
        open={!!selected}
        size={screens.md ? 720 : "100%"}
        onClose={() => {
          setSelected(undefined);
          setActionError(undefined);
        }}
        title={
          selected && (
            <Space wrap size={4}>
              <span>{selected.camera}</span>
              <Tag style={{ marginInlineEnd: 0 }}>{selected.label}</Tag>
              {selected.stationary && <Tag color="gold">stationary</Tag>}
            </Space>
          )
        }
      >
        {selected && (
          <Flex vertical gap={16}>
            {actionError && (
              <Alert
                type="error"
                showIcon
                title="The event could not be deleted"
                description={actionError}
                closable
                onClose={() => setActionError(undefined)}
              />
            )}
            <Snapshot key={selected.id} event={selected} />
            {selected.has_clip ? (
              <video
                key={selected.id}
                controls
                playsInline
                src={`/api/events/${selected.id}/clip.mp4`}
                poster={selected.has_snapshot ? `/api/events/${selected.id}/snapshot.jpg` : undefined}
                style={{ width: "100%", maxHeight: 360, background: "#000", borderRadius: token.borderRadiusLG }}
              />
            ) : (
              <Alert type="info" showIcon title="No clip was kept for this event." />
            )}
            <Descriptions
              size="small"
              column={1}
              bordered
              items={[
                {
                  key: "time",
                  label: "Time",
                  children: clock(selected.start_time) + (selected.end_time ? " – " + clock(selected.end_time) : " – ongoing"),
                },
                {
                  key: "duration",
                  label: "Duration",
                  children: selected.end_time ? lasted(selected.end_time - selected.start_time) : "Still going",
                },
                {
                  key: "score",
                  label: "Score",
                  children: `${percent(selected.score)} now, ${percent(selected.top_score)} at most`,
                },
                { key: "state", label: "Movement", children: selected.stationary ? "Stationary" : "Moving" },
                {
                  key: "zones",
                  label: "Zones entered",
                  children: selected.entered_zones.length ? (
                    selected.entered_zones.map((z) => <Tag key={z}>{z}</Tag>)
                  ) : (
                    <Typography.Text type="secondary">None</Typography.Text>
                  ),
                },
              ]}
            />
            <Flex justify="flex-end">
              <Popconfirm
                title="Delete this event?"
                description="Its recordings stay."
                okText="Delete"
                okButtonProps={{ danger: true }}
                onConfirm={remove}
              >
                <Button danger icon={<DeleteOutlined />} loading={deleting}>
                  Delete event
                </Button>
              </Popconfirm>
            </Flex>
          </Flex>
        )}
      </Drawer>
    </Flex>
  );
}
