// CamerasPanel lists every camera of the pool with where it records, its
// runtime state, memory buffer and pending upload, and expands into detail.
import { Button, Card, Empty, Grid, Space, Table, Tag, Typography, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import { count, rate, size } from "../../lib/format";
import {
  cameraHistoryFps,
  cameraState,
  formatTime,
  formatWhen,
  historyTimes,
  known,
  percent,
  recordingNode,
  stateColor,
} from "../../lib/system";
import type { ArchiveUse, CameraStatus } from "../../hooks/useSystemStatus";
import type { Overview, OverviewCamera } from "../../hooks/useSystemOverview";
import type { NvrCameraStorage, NvrStats } from "../../hooks/useSystemDetails";
import Sparkline from "./Sparkline";
import { DetailBox, Facts, SectionHead } from "./parts";
import type { Fact } from "./parts";

export type CameraRow = {
  camera: CameraStatus;
  overview?: OverviewCamera;
  archive?: ArchiveUse;
};

type Props = {
  cameras: CameraStatus[];
  overview?: Overview;
  archive?: Record<string, ArchiveUse>;
  storage?: Record<string, NvrCameraStorage>;
  quotaTotal?: number;
  history?: NvrStats[];
  historyNote?: string;
  expanded?: string;
  onToggle: (name: string) => void;
};

function stateInfo(camera: CameraStatus, overview?: OverviewCamera): { label: string; color?: string } {
  switch (cameraState(camera, overview)) {
    case "off":
      return { label: "Off" };
    case "moving":
      return { label: `Moving to ${overview?.owner || camera.owner || "another device"}`, color: "warning" };
    case "recording":
      return { label: "Recording", color: "success" };
    case "offline":
      return {
        label: overview?.error ? `Not connected: ${overview.error}` : "Not connected",
        color: "error",
      };
    default:
      return { label: "unknown" };
  }
}

function cameraErrors(row: CameraRow): string[] {
  const seen = new Set<string>();
  const values = [row.camera.runtime?.last_error, row.overview?.error, row.overview?.queue?.last_error];
  return values.filter((v): v is string => {
    if (!v || seen.has(v)) return false;
    seen.add(v);
    return true;
  });
}

function queueFailures(row: CameraRow): number {
  return row.overview?.queue?.failures ?? 0;
}

function MotionTag({ overview }: { overview?: OverviewCamera }) {
  if (!overview) return <Typography.Text type="secondary">–</Typography.Text>;
  return overview.motion ? <Tag color="processing">motion</Tag> : <Typography.Text type="secondary">quiet</Typography.Text>;
}

function PendingText({ camera }: { camera: CameraStatus }) {
  const b = camera.buffer;
  if (!b || b.pending_bytes <= 0) return <Typography.Text type="secondary">none</Typography.Text>;
  return (
    <>
      {size(b.pending_bytes)} · {count(b.pending_segments, "segment")}
    </>
  );
}

function QueueWaiting({ row }: { row: CameraRow }) {
  const q = row.overview?.queue;
  const parts: string[] = [];
  if (q) {
    if (q.ready_files) parts.push(`${count(q.ready_files, "file")} ready`);
    if (q.inflight_files) parts.push(`${q.inflight_files} sending`);
    if (q.staged_files) parts.push(`${count(q.staged_files, "file")} staged`);
  }
  const failures = queueFailures(row);
  return (
    <Space direction="vertical" size={2}>
      <PendingText camera={row.camera} />
      {parts.length > 0 && (
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          {parts.join(" · ")}
        </Typography.Text>
      )}
      {failures > 0 && (
        <Tag color="warning" style={{ marginInlineEnd: 0 }} title={q?.last_error}>
          {count(failures, "failure")}
        </Tag>
      )}
    </Space>
  );
}

function ErrorCell({ row }: { row: CameraRow }) {
  const errors = cameraErrors(row);
  if (errors.length === 0) return <Typography.Text type="secondary">none</Typography.Text>;
  return (
    <Space direction="vertical" size={0}>
      {errors.map((err) => (
        <Typography.Text
          key={err}
          type="danger"
          className="sys-obj-key"
          title={err}
          style={{ maxWidth: 200, fontSize: 12 }}
        >
          {err}
        </Typography.Text>
      ))}
    </Space>
  );
}

function FpsHistoryBox({
  name,
  history,
  historyNote,
}: {
  name: string;
  history?: NvrStats[];
  historyNote?: string;
}) {
  const { token } = theme.useToken();
  const fps = cameraHistoryFps(history, name);
  const times = historyTimes(history);
  return (
    <DetailBox title="FPS history">
      {!history || history.length === 0 ? (
        <Typography.Text type="secondary">{historyNote || "No server stats history yet."}</Typography.Text>
      ) : (
        <Space direction="vertical" size={10} style={{ width: "100%" }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 2 }}>
              Camera FPS history
            </Typography.Text>
            <Sparkline
              series={[{ name: "Camera fps", values: fps.camera, color: token.colorSuccess }]}
              height={36}
              ariaLabel="Camera FPS history"
              formatValue={(n) => `${n.toFixed(1)} fps`}
              times={times}
              emptyText="Not measured for this camera"
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 2 }}>
              Motion FPS history
            </Typography.Text>
            <Sparkline
              series={[{ name: "Motion fps", values: fps.motion, color: token.colorInfo }]}
              height={36}
              ariaLabel="Motion FPS history"
              formatValue={(n) => `${n.toFixed(1)} fps`}
              times={times}
              emptyText="Not measured for this camera"
            />
          </div>
        </Space>
      )}
    </DetailBox>
  );
}

function CameraDetail({
  row,
  archiveTotal,
  quotaTotal,
  storage,
  history,
  historyNote,
}: {
  row: CameraRow;
  archiveTotal: number;
  quotaTotal?: number;
  storage?: NvrCameraStorage;
  history?: NvrStats[];
  historyNote?: string;
}) {
  const c = row.camera;
  const o = row.overview;
  const r = c.runtime;
  const b = c.buffer;
  const arc = row.archive;
  const q = o?.queue;
  const state = stateInfo(c, o);
  const shareBasis = quotaTotal && quotaTotal > 0 ? quotaTotal : archiveTotal;
  const shareLabel = quotaTotal && quotaTotal > 0 ? "Share of quota" : "Share of archive";

  const streamFacts: Fact[] = [
    { label: "Source", value: r?.source || "–" },
    { label: "State", value: r ? <Tag color={stateColor(r.state)}>{r.state}</Tag> : <Typography.Text type="secondary">not running here</Typography.Text> },
    { label: "Since", value: formatWhen(r?.since) },
    { label: "Restarts", value: r ? r.restarts : "–" },
    { label: "FPS", value: r ? `${r.fps.toFixed(1)} fps` : "–" },
    { label: "Recording", value: c.running_here ? "here" : `on ${recordingNode(c, o)}` },
    { label: "Camera state", value: <Tag color={state.color}>{state.label}</Tag> },
    { label: "Assigned owner", value: o?.owner || c.owner || "–" },
    { label: "Active on", value: o?.active || "–" },
    { label: "Motion", value: o ? (o.motion ? "motion" : "quiet") : "–" },
    { label: "Upload enabled", value: o ? (o.upload ? "yes" : "no") : "–" },
    {
      label: "Last error",
      value: r?.last_error || o?.error ? (
        <Typography.Text type="danger" className="sys-error-text">
          {r?.last_error || o?.error}
        </Typography.Text>
      ) : (
        "none"
      ),
    },
  ];

  const bufferFacts: Fact[] = b
    ? [
        { label: "Segments", value: b.segments },
        { label: "Memory", value: size(b.memory_bytes) },
        { label: "Hot window", value: b.hot_window || "–" },
        { label: "Priority", value: b.priority ?? "–" },
        { label: "Oldest", value: formatWhen(b.oldest) },
        { label: "Newest", value: formatWhen(b.newest) },
        { label: "Last data", value: formatWhen(b.last_data) },
        { label: "Bytes in", value: b.bytes_in !== undefined ? size(b.bytes_in) : "–" },
        {
          label: "Dropped",
          value: `${count(b.segments_dropped ?? 0, "segment")} · ${size(b.bytes_dropped ?? 0)}`,
        },
        {
          label: "Uploaded from buffer",
          value: `${count(b.segments_uploaded ?? 0, "segment")} · ${size(b.bytes_uploaded ?? 0)}`,
        },
      ]
    : [];

  const queueFacts: Fact[] = q
    ? [
        { label: "Staged", value: `${count(q.staged_segments ?? 0, "segment")} · ${size(q.staged_bytes ?? 0)}` },
        { label: "Ready", value: `${count(q.ready_segments ?? 0, "segment")} · ${size(q.ready_bytes ?? 0)}` },
        { label: "In flight", value: `${count(q.inflight_files ?? 0, "file")} · ${size(q.inflight_bytes ?? 0)}` },
        { label: "Uploaded", value: `${count(q.uploaded ?? 0, "file")} · ${size(q.uploaded_bytes ?? 0)}` },
        { label: "Failures", value: q.failures ?? 0 },
        { label: "Last upload", value: formatWhen(q.last_upload) },
        {
          label: "Last error",
          value: q.last_error ? (
            <Typography.Text type="danger" className="sys-error-text">
              {q.last_error}
            </Typography.Text>
          ) : (
            "none"
          ),
        },
      ]
    : [];

  return (
    <div className="sys-detail-grid two">
      <DetailBox title="Stream">
        <Facts items={streamFacts} />
      </DetailBox>
      <DetailBox title="Memory buffer">
        {b ? (
          <Facts items={bufferFacts} />
        ) : (
          <Typography.Text type="secondary">This node holds no buffer for the camera.</Typography.Text>
        )}
      </DetailBox>
      <DetailBox title="Upload queue">
        {q ? (
          <Facts items={queueFacts} />
        ) : (
          <Typography.Text type="secondary">No upload queue reported for this camera.</Typography.Text>
        )}
      </DetailBox>
      <DetailBox title="Archive">
        {arc ? (
          <Facts
            items={[
              { label: "Recordings", value: arc.recordings },
              { label: "Stored", value: size(arc.bytes) },
              { label: "Oldest", value: formatWhen(arc.oldest) },
              { label: shareLabel, value: `${percent(arc.bytes, shareBasis).toFixed(1)}%` },
              { label: "Avg bandwidth", value: storage ? `${storage.bandwidth.toFixed(1)} MB/h` : "–" },
            ]}
          />
        ) : (
          <Typography.Text type="secondary">No archived recordings are known for this camera.</Typography.Text>
        )}
      </DetailBox>
      <FpsHistoryBox name={c.name} history={history} historyNote={historyNote} />
    </div>
  );
}

export default function CamerasPanel({
  cameras,
  overview,
  archive,
  storage,
  quotaTotal,
  history,
  historyNote,
  expanded,
  onToggle,
}: Props) {
  const wide = !!Grid.useBreakpoint().md;
  const byName = new Map((overview?.cameras ?? []).map((c) => [c.name, c]));
  const rows: CameraRow[] = [...cameras]
    .map((camera) => ({ camera, overview: byName.get(camera.name), archive: archive?.[camera.name] }))
    .sort((a, b) => a.camera.name.localeCompare(b.camera.name));
  const archiveTotal = Object.values(archive ?? {}).reduce((n, a) => n + a.bytes, 0);

  const streaming = rows.filter((r) => r.camera.running_here).length;
  const pending = rows.reduce((n, r) => n + (r.camera.buffer?.pending_bytes ?? 0), 0);

  const columns: ColumnsType<CameraRow> = [
    {
      title: "Camera",
      key: "camera",
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <Typography.Text strong>{row.camera.name}</Typography.Text>
          {row.camera.url && (
            <Typography.Text type="secondary" className="sys-obj-key" style={{ fontSize: 11, maxWidth: 200 }} title={row.camera.url}>
              {row.camera.url}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: "Recording",
      key: "recording",
      render: (_, row) => {
        if (row.camera.running_here) return <Tag color="success">here</Tag>;
        return <Tag>on {recordingNode(row.camera, row.overview)}</Tag>;
      },
    },
    {
      title: "State",
      key: "state",
      render: (_, row) => {
        const info = stateInfo(row.camera, row.overview);
        const r = row.camera.runtime;
        return (
          <Space direction="vertical" size={2}>
            <Space size={4} wrap>
              <Tag color={info.color}>{info.label}</Tag>
              {r && <Tag color={stateColor(r.state)}>{r.state}</Tag>}
              {r && r.restarts > 0 && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {count(r.restarts, "restart")}
                </Typography.Text>
              )}
            </Space>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              {r ? `${r.source || "source"} · since ${formatTime(r.since)}` : "not running here"}
            </Typography.Text>
          </Space>
        );
      },
    },
    {
      title: "FPS",
      key: "fps",
      render: (_, row) => {
        const r = row.camera.runtime;
        return (
          <>
            <div>{r ? r.fps.toFixed(1) : "–"}</div>
            {row.overview && known(row.overview.rate) && (
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {rate(row.overview.rate)}
              </Typography.Text>
            )}
          </>
        );
      },
    },
    {
      title: "Motion",
      key: "motion",
      render: (_, row) => <MotionTag overview={row.overview} />,
    },
    {
      title: "In memory",
      key: "memory",
      render: (_, row) => {
        const b = row.camera.buffer;
        if (!b) return "–";
        return (
          <>
            <div>
              {size(b.memory_bytes)} · {count(b.segments, "segment")}
            </div>
            {b.oldest && b.newest && (
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {formatTime(b.oldest)} → {formatTime(b.newest)}
              </Typography.Text>
            )}
          </>
        );
      },
    },
    {
      title: "Waiting to upload",
      key: "pending",
      render: (_, row) => <QueueWaiting row={row} />,
    },
    {
      title: "Error",
      key: "error",
      render: (_, row) => <ErrorCell row={row} />,
    },
    {
      title: "",
      key: "details",
      render: (_, row) => {
        const open = expanded === row.camera.name;
        return (
          <Button
            size="small"
            type="link"
            onClick={() => onToggle(row.camera.name)}
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} details for ${row.camera.name}`}
          >
            {open ? "Hide" : "Details"}
          </Button>
        );
      },
    },
  ];

  return (
    <div>
      <SectionHead
        title="Cameras"
        count={count(cameras.length, "camera")}
        tags={
          cameras.length > 0 ? (
            <>
              <Tag color={streaming > 0 ? "success" : "default"}>{streaming} streaming here</Tag>
              {cameras.length - streaming > 0 && <Tag>{cameras.length - streaming} elsewhere</Tag>}
              {pending > 0 && <Tag color="processing">{size(pending)} to upload</Tag>}
            </>
          ) : undefined
        }
      />

      {wide ? (
        <Card size="small" styles={{ body: { padding: 0 } }}>
          <Table<CameraRow>
            rowKey={(row) => row.camera.name}
            size="small"
            columns={columns}
            dataSource={rows}
            pagination={false}
            scroll={{ x: 1180 }}
            locale={{ emptyText: <Empty description="No data" /> }}
            expandable={{
              expandedRowKeys: expanded ? [expanded] : [],
              onExpand: (_, row) => onToggle(row.camera.name),
              expandedRowRender: (row) => (
                <CameraDetail
                  row={row}
                  archiveTotal={archiveTotal}
                  quotaTotal={quotaTotal}
                  storage={storage?.[row.camera.name]}
                  history={history}
                  historyNote={historyNote}
                />
              ),
            }}
          />
        </Card>
      ) : rows.length === 0 ? (
        <Card size="small">
          <Empty description="No data" />
        </Card>
      ) : (
        <div className="sys-mobile-cards">
          {rows.map((row) => {
            const c = row.camera;
            const o = row.overview;
            const r = c.runtime;
            const b = c.buffer;
            const open = expanded === c.name;
            const errors = cameraErrors(row);
            const failures = queueFailures(row);
            const info = stateInfo(c, o);
            return (
              <Card
                key={c.name}
                size="small"
                title={
                  <Space size={6} wrap>
                    <Typography.Text strong>{c.name}</Typography.Text>
                    <Tag color={c.running_here ? "success" : "default"}>
                      {c.running_here ? "here" : `on ${recordingNode(c, o)}`}
                    </Tag>
                  </Space>
                }
                extra={
                  <Button
                    size="small"
                    type="link"
                    onClick={() => onToggle(c.name)}
                    aria-expanded={open}
                    aria-label={`${open ? "Hide" : "Show"} details for ${c.name}`}
                  >
                    {open ? "Hide" : "Details"}
                  </Button>
                }
              >
                <Space wrap size={4} style={{ marginBottom: 10 }}>
                  <Tag color={info.color}>{info.label}</Tag>
                  {r ? <Tag color={stateColor(r.state)}>{r.state}</Tag> : <Tag>not running here</Tag>}
                  {r && r.restarts > 0 && <Tag color="warning">{count(r.restarts, "restart")}</Tag>}
                  <MotionTag overview={o} />
                </Space>
                <Facts
                  items={[
                    { label: "FPS", value: r ? `${r.fps.toFixed(1)} fps` : "–" },
                    { label: "Stream", value: o && known(o.rate) ? rate(o.rate) : "–" },
                    { label: "In memory", value: b ? `${size(b.memory_bytes)} · ${count(b.segments, "segment")}` : "–" },
                    { label: "Waiting to upload", value: <PendingText camera={c} /> },
                    {
                      label: "Upload failures",
                      value:
                        failures > 0 ? (
                          <Tag color="warning" style={{ marginInlineEnd: 0 }} title={o?.queue?.last_error}>
                            {count(failures, "failure")}
                          </Tag>
                        ) : (
                          "none"
                        ),
                    },
                    { label: "Source", value: r?.source || "–" },
                    { label: "Restarts", value: r ? r.restarts : "–" },
                  ]}
                />
                <div style={{ marginTop: 10 }}>
                  <Facts
                    items={[
                      {
                        label: "Error",
                        value:
                          errors.length > 0 ? (
                            errors.map((err) => (
                              <div key={err}>
                                <Typography.Text type="danger" className="sys-error-text" title={err}>
                                  {err}
                                </Typography.Text>
                              </div>
                            ))
                          ) : (
                            "none"
                          ),
                      },
                    ]}
                  />
                </div>
                {open && (
                  <div style={{ marginTop: 12 }}>
                    <CameraDetail
                      row={row}
                      archiveTotal={archiveTotal}
                      quotaTotal={quotaTotal}
                      storage={storage?.[c.name]}
                      history={history}
                      historyNote={historyNote}
                    />
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
