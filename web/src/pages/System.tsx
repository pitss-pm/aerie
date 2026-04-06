// The System page: this node's health, memory, upload, archive, buffer, cameras and mesh.
import { useState } from "react";
import { Alert, Button, Card, Col, Descriptions, Progress, Row, Skeleton, Space, Statistic, Switch, Table, Tag, Typography, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import { ReloadOutlined } from "@ant-design/icons";
import { clock, count, rate, size } from "../lib/format";
import { useSystemStatus } from "../hooks/useSystemStatus";
import type { CameraStatus, MeshMember } from "../hooks/useSystemStatus";

// when turns an API time (RFC 3339) into local time.
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "never");

export default function System() {
  const { token } = theme.useToken();
  const [live, setLive] = useState(true);
  const { status, health, updatedAt, error, loading, reload } = useSystemStatus(live ? 5000 : 0);

  if (!status) {
    return (
      <>
        {error && <Alert type="error" showIcon message="The node's status cannot be read" description={error} style={{ marginBottom: 16 }} />}
        <Skeleton active paragraph={{ rows: 6 }} />
      </>
    );
  }

  const mem = status.memory;
  const memPercent = mem.budget > 0 ? Math.min(100, (mem.used / mem.budget) * 100) : 0;
  const memBad = memPercent > 90;
  const up = status.upload;
  const arc = status.archive;
  const rings = status.cameras.flatMap((c) => (c.buffer ? [c.buffer] : []));
  const segments = rings.reduce((n, b) => n + b.segments, 0);
  const pendingBytes = rings.reduce((n, b) => n + b.pending_bytes, 0);
  const pendingSegments = rings.reduce((n, b) => n + b.pending_segments, 0);
  const quotaPercent = arc.quota_total ? Math.min(100, ((arc.quota_used ?? 0) / arc.quota_total) * 100) : 0;

  const cameraColumns: ColumnsType<CameraStatus> = [
    { title: "Camera", dataIndex: "name", render: (name: string) => <Typography.Text strong>{name}</Typography.Text> },
    {
      title: "Runs",
      key: "runs",
      render: (_, c) => (c.running_here ? <Tag color="success">here</Tag> : <Tag>on {c.owner || "another device"}</Tag>),
    },
    {
      title: "State",
      key: "state",
      render: (_, c) =>
        c.runtime ? (
          <Space size={4} wrap>
            <Tag color={c.runtime.state === "running" ? "success" : c.runtime.state === "error" ? "error" : "default"}>{c.runtime.state}</Tag>
            {c.runtime.restarts > 0 && <Typography.Text type="secondary">{count(c.runtime.restarts, "restart")}</Typography.Text>}
          </Space>
        ) : (
          <Typography.Text type="secondary">not running here</Typography.Text>
        ),
    },
    { title: "FPS", key: "fps", responsive: ["md"], render: (_, c) => (c.runtime ? c.runtime.fps.toFixed(1) : "–") },
    {
      title: "In memory",
      key: "memory",
      render: (_, c) => (c.buffer ? `${size(c.buffer.memory_bytes)} · ${count(c.buffer.segments, "segment")}` : "–"),
    },
    {
      title: "Waiting to upload",
      key: "pending",
      responsive: ["md"],
      render: (_, c) =>
        c.buffer && c.buffer.pending_bytes > 0 ? (
          `${size(c.buffer.pending_bytes)} · ${count(c.buffer.pending_segments, "segment")}`
        ) : (
          <Typography.Text type="secondary">none</Typography.Text>
        ),
    },
  ];

  const meshColumns: ColumnsType<MeshMember> = [
    {
      title: "Node",
      dataIndex: "id",
      render: (id: string, m) => (
        <Space size={4} wrap>
          <Typography.Text strong>{id}</Typography.Text>
          {m.self && <Tag color="blue">this node</Tag>}
          {m.draining && <Tag color="warning">draining</Tag>}
        </Space>
      ),
    },
    { title: "Platform", dataIndex: "platform", render: (p?: string) => p || "unknown" },
    { title: "CPU", key: "cpu", render: (_, m) => (m.load ? `${Math.round(m.load.cpu ?? 0)}%` : "–") },
    { title: "Video in memory", key: "mem", responsive: ["md"], render: (_, m) => (m.load ? size(m.load.mem_used ?? 0) : "–") },
    {
      title: "Network",
      key: "net",
      responsive: ["lg"],
      render: (_, m) => (m.load ? `in ${rate(m.load.net_in ?? 0)} · out ${rate(m.load.net_out ?? 0)}` : "–"),
    },
    { title: "Cameras", key: "cameras", render: (_, m) => m.active?.length ?? 0 },
  ];

  return (
    <>
      <Card style={{ marginBottom: 16 }} styles={{ body: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 } }}>
        <Typography.Title level={4} style={{ margin: 0 }}>
          System
        </Typography.Title>
        <Tag color="blue">{status.node}</Tag>
        <Tag>pool v{status.pool_version}</Tag>
        {health ? (
          <Tag color={health.status === "ok" ? "success" : "error"}>health: {health.status}</Tag>
        ) : (
          <Tag>health: unknown</Tag>
        )}
        <Typography.Text type="secondary">{updatedAt ? `Updated ${clock(updatedAt.getTime() / 1000)}` : "Waiting for the first update"}</Typography.Text>
        <Space wrap style={{ marginLeft: "auto" }}>
          <Switch checkedChildren="Live" unCheckedChildren="Paused" checked={live} onChange={setLive} aria-label="Refresh every 5 seconds" />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={reload} aria-label="Refresh now" />
          <Button href="/metrics" target="_blank" rel="noreferrer">
            Prometheus
          </Button>
        </Space>
      </Card>

      {error && <Alert type="error" showIcon message="The last refresh failed" description={error} style={{ marginBottom: 16 }} />}

      <Row gutter={[16, 16]}>
        <Col xs={24} md={12} xl={6}>
          <Card size="small" title="Memory" extra={mem.pressure ? <Tag color="warning">pressure</Tag> : null}>
            <Statistic title="Used" value={size(mem.used)} suffix={`of ${size(mem.budget)}`} />
            <Progress
              percent={Number(memPercent.toFixed(1))}
              status={memBad ? "exception" : "normal"}
              strokeColor={memBad ? token.colorError : token.colorSuccess}
              aria-label="Memory used of its budget"
            />
            <Typography.Text type="secondary">
              {size(mem.min)} min · {size(mem.max)} max · {mem.source}
            </Typography.Text>
          </Card>
        </Col>

        <Col xs={24} md={12} xl={6}>
          <Card size="small" title="Upload">
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: "sink", label: "Sink", children: up.sink || "none", span: 2 },
                { key: "queued", label: "Queued", children: up.queued },
                { key: "flight", label: "In flight", children: up.in_flight },
                { key: "uploaded", label: "Uploaded", children: up.uploaded },
                { key: "bytes", label: "Bytes", children: size(up.bytes) },
                { key: "failures", label: "Failures", children: up.failures },
                { key: "last", label: "Last", children: when(up.last_upload) },
              ]}
            />
            {(up.failures > 0 || up.last_error) && (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 8 }}
                message="Uploads are failing"
                description={up.last_error || `${count(up.failures, "upload")} failed`}
              />
            )}
          </Card>
        </Col>

        <Col xs={24} md={12} xl={6}>
          <Card
            size="small"
            title="Archive"
            extra={
              <Space size={4}>
                <Tag color={arc.supported ? "success" : "default"}>{arc.supported ? "supported" : "off"}</Tag>
                {arc.supported && <Tag color={arc.ready ? "success" : "warning"}>{arc.ready ? "ready" : "not ready"}</Tag>}
              </Space>
            }
          >
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: "recordings", label: "Recordings", children: arc.recordings },
                { key: "bytes", label: "Bytes", children: size(arc.bytes) },
              ]}
            />
            {arc.quota_total ? (
              <>
                <Progress
                  percent={Number(quotaPercent.toFixed(1))}
                  status={quotaPercent > 90 ? "exception" : "normal"}
                  strokeColor={quotaPercent > 90 ? token.colorError : undefined}
                  aria-label="Archive quota used"
                />
                <Typography.Text type="secondary">
                  {size(arc.quota_used ?? 0)} of {size(arc.quota_total)}
                </Typography.Text>
              </>
            ) : null}
            {arc.last_error && <Alert type="warning" showIcon style={{ marginTop: 8 }} message="The archive reports an error" description={arc.last_error} />}
          </Card>
        </Col>

        <Col xs={24} md={12} xl={6}>
          <Card size="small" title="Buffer">
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: "segments", label: "Segments", children: count(segments, "segment") },
                { key: "bytes", label: "In memory", children: size(status.buffer.used) },
                { key: "pending", label: "To upload", children: `${size(pendingBytes)} (${count(pendingSegments, "segment")})`, span: 2 },
              ]}
            />
            <Typography.Text type="secondary">
              Evicted: {count(status.buffer.evicted_from_hot_window, "segment")} from the hot window, {count(status.buffer.evicted_before_upload, "segment")} before upload
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Card size="small" title="Cameras" style={{ marginTop: 16 }}>
        <Table rowKey="name" size="small" columns={cameraColumns} dataSource={status.cameras} pagination={false} scroll={{ x: 640 }} />
      </Card>

      {status.mesh && (
        <Card
          size="small"
          title="Mesh"
          extra={<Typography.Text type="secondary">{count(status.mesh.members.length, "member")}</Typography.Text>}
          style={{ marginTop: 16 }}
        >
          <Table rowKey="id" size="small" columns={meshColumns} dataSource={status.mesh.members} pagination={false} scroll={{ x: 720 }} />
          <Typography.Text type="secondary" style={{ display: "block", marginTop: 8 }}>
            Heartbeats: {status.mesh.stats.sent} sent · {status.mesh.stats.received} received · {status.mesh.stats.rejected} rejected
          </Typography.Text>
        </Card>
      )}
    </>
  );
}
