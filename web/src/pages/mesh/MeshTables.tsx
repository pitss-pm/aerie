// The Mesh page tables: Links, Cameras, Queues by camera, Uploads in
// progress and Upload log. Sections without rows are left out, as on the
// static page, except Cameras which always shows its (possibly empty) table.
import { useId, type ReactNode } from "react";
import { Card, Table, Tag, Tooltip, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { countOf, type CameraState } from "./format";
import {
  cameraRows,
  elapsedText,
  linkRows,
  logRows,
  queueRows,
  uploadRows,
  type CameraRow,
  type LinkRow,
  type LogRow,
  type QueueRow,
  type UploadRow,
} from "./tracking";
import type { Overview } from "./types";

function Section({
  title,
  count,
  description,
  children,
}: {
  title: string;
  count: string;
  description?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <Card
      size="small"
      className="mesh-section"
      role="region"
      aria-labelledby={titleId}
      title={
        <Typography.Title id={titleId} level={2} className="mesh-section-title">
          {title}
        </Typography.Title>
      }
      extra={<Typography.Text type="secondary">{count}</Typography.Text>}
      styles={{ body: { padding: 0 } }}
    >
      {description && <p className="mesh-section-desc">{description}</p>}
      {children}
    </Card>
  );
}

function StateTag({ state }: { state: CameraState }) {
  const color =
    state.kind === "recording" ? "success" : state.kind === "moving" ? "warning" : state.kind === "error" ? "error" : "default";
  return <Tag color={color}>{state.label}</Tag>;
}

const linkColumns: ColumnsType<LinkRow> = [
  { title: "Measured by", dataIndex: "by", render: (v: string) => <Typography.Text strong>{v}</Typography.Text> },
  { title: "About", dataIndex: "about" },
  { title: "Latency", dataIndex: "latency" },
  { title: "Hops", dataIndex: "hops" },
  {
    title: "Heartbeats lost",
    dataIndex: "lossText",
    render: (text: string, r: LinkRow) => (r.warn ? <Tag color="warning">⚠ {text}</Tag> : text),
  },
];

const cameraColumns: ColumnsType<CameraRow> = [
  { title: "Camera", dataIndex: "name", render: (v: string) => <Typography.Text strong>{v}</Typography.Text> },
  { title: "Recorded by", dataIndex: "recordedBy" },
  { title: "Video", dataIndex: "video" },
  { title: "In memory", dataIndex: "memory" },
  { title: "Upload queue", dataIndex: "queue" },
  {
    title: "Motion",
    dataIndex: "motion",
    render: (v: string) => (v === "Now" ? <Tag color="success">Now</Tag> : v),
  },
  { title: "State", dataIndex: "state", render: (s: CameraState) => <StateTag state={s} /> },
];

const queueColumns: ColumnsType<QueueRow> = [
  { title: "Device", dataIndex: "device" },
  { title: "Camera", dataIndex: "camera" },
  { title: "In memory", dataIndex: "memory" },
  { title: "Waiting to upload", dataIndex: "waiting" },
  { title: "Ready to send", dataIndex: "ready" },
  { title: "Sending", dataIndex: "sending" },
  { title: "Uploaded", dataIndex: "uploaded" },
  {
    title: "Failures",
    dataIndex: "failures",
    render: (v: string, r: QueueRow) => (r.failureWarn ? <Tag color="warning">{v}</Tag> : v),
  },
];

const uploadColumns = (now: number): ColumnsType<UploadRow> => [
  { title: "Camera", dataIndex: "camera" },
  {
    title: "File",
    dataIndex: "file",
    render: (v: string, r: UploadRow) => (
      <Tooltip title={r.fullKey}>
        <span className="mesh-file">{v}</span>
      </Tooltip>
    ),
  },
  { title: "Sent", dataIndex: "sent" },
  { title: "Started", dataIndex: "started", render: (v: number) => elapsedText(v, now) },
  { title: "Attempt", dataIndex: "attempts" },
];

const logColumns: ColumnsType<LogRow> = [
  { title: "When", dataIndex: "when" },
  { title: "Camera", dataIndex: "camera" },
  {
    title: "File",
    dataIndex: "file",
    render: (v: string, r: LogRow) => (
      <Tooltip title={r.fullKey}>
        <span className="mesh-file">{v}</span>
      </Tooltip>
    ),
  },
  {
    title: "Result",
    dataIndex: "result",
    render: (v: string, r: LogRow) => <Tag color={r.ok ? "success" : "error"}>{v}</Tag>,
  },
  { title: "Size", dataIndex: "size" },
  { title: "Took", dataIndex: "took" },
];

export default function MeshTables({ overview, now }: { overview: Overview; now: number }) {
  const links = linkRows(overview.nodes);
  const cameras = cameraRows(overview);
  const queues = queueRows(overview.nodes);
  const sending = uploadRows(overview.uploads);
  const log = logRows(overview.uploads);

  return (
    <>
      {links.length > 0 && (
        <Section title="Links" count={countOf(links.length, "link")}>
          <Table<LinkRow>
            rowKey="key"
            size="small"
            columns={linkColumns}
            dataSource={links}
            pagination={false}
            scroll={{ x: 620 }}
          />
        </Section>
      )}

      <Section title="Cameras" count={countOf(cameras.length, "camera")}>
        <Table<CameraRow>
          rowKey="key"
          size="small"
          columns={cameraColumns}
          dataSource={cameras}
          pagination={false}
          scroll={{ x: 820 }}
        />
      </Section>

      {queues.length > 0 && (
        <Section
          title="Queues by camera"
          description="What each camera holds in memory and has left to upload on its device."
          count={countOf(queues.length, "row")}
        >
          <Table<QueueRow>
            rowKey="key"
            size="small"
            columns={queueColumns}
            dataSource={queues}
            pagination={false}
            scroll={{ x: 840 }}
          />
        </Section>
      )}

      {sending.length > 0 && (
        <Section title="Uploads in progress" count={countOf(sending.length, "upload")}>
          <Table<UploadRow>
            rowKey="key"
            size="small"
            columns={uploadColumns(now)}
            dataSource={sending}
            pagination={false}
            scroll={{ x: 620 }}
          />
        </Section>
      )}

      {log.length > 0 && (
        <Section title="Upload log" count={countOf(log.length, "entry", "entries")}>
          <Table<LogRow>
            rowKey="key"
            size="small"
            columns={logColumns}
            dataSource={log}
            pagination={false}
            scroll={{ x: 700 }}
          />
        </Section>
      )}
    </>
  );
}
