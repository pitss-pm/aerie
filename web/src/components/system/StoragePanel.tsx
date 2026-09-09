// StoragePanel shows where recordings go, the quota and disk headroom, the
// retention range, recording days and each camera's share of the quota.
import { Alert, Card, Col, Empty, Progress, Row, Space, Table, Tag, Tooltip, Typography, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import { count, rate, size } from "../../lib/format";
import { formatWhen, known, percent, storageOldest } from "../../lib/system";
import type { ArchiveUse, SystemStatus } from "../../hooks/useSystemStatus";
import type { Overview, OverviewCamera } from "../../hooks/useSystemOverview";
import { STATS_API_OFF } from "../../hooks/useSystemDetails";
import type { SystemDetails, NvrCameraStorage } from "../../hooks/useSystemDetails";
import type { Fact } from "./parts";
import { Facts, SectionHead } from "./parts";

type Props = {
  status: SystemStatus;
  overview?: Overview;
  details: SystemDetails;
};

type StorageRow = {
  name: string;
  camera?: OverviewCamera;
  archive?: ArchiveUse;
  storage?: NvrCameraStorage;
  aggregate?: { bytes: number; share: number; hint: string };
};

export default function StoragePanel({ status, overview, details }: Props) {
  const { token } = theme.useToken();
  const arc = status.archive;
  const up = status.upload;
  const storage = overview?.storage;
  const selfLoad = overview?.nodes?.find((n) => n.self)?.load;
  const archiveCameras = arc.cameras ?? {};

  const quotaTotal = arc.quota_total || storage?.total || 0;
  const quotaUsed = arc.quota_used ?? storage?.used ?? 0;
  const quotaPercent = percent(quotaUsed, quotaTotal);
  const quotaUsedTooMuch = quotaPercent > 90;

  const diskTotal = selfLoad?.disk_total;
  const diskFree = selfLoad?.disk_free;
  const hasDisk = known(diskTotal) && diskTotal > 0 && known(diskFree);
  const diskUsedPercent = hasDisk ? percent(diskTotal - diskFree, diskTotal) : 0;
  const diskLow = hasDisk && diskUsedPercent > 95;

  const oldest = storageOldest(archiveCameras);
  const newestInMemory = status.cameras
    .map((c) => c.buffer?.newest)
    .filter((v): v is string => !!v)
    .map((v) => ({ v, t: new Date(v).getTime() }))
    .filter((x) => !Number.isNaN(x.t))
    .sort((a, b) => b.t - a.t)[0]?.v;
  const days = details.recordingDays;

  const totalArchive =
    arc.bytes ||
    Object.values(archiveCameras).reduce((n, a) => n + a.bytes, 0);
  const shareBasis = quotaTotal > 0 ? quotaTotal : totalArchive;
  const otherBytes = quotaTotal > 0 ? Math.max(quotaUsed - totalArchive, 0) : 0;
  const unusedBytes = quotaTotal > 0 ? Math.max(quotaTotal - quotaUsed, 0) : 0;
  const byName = new Map((overview?.cameras ?? []).map((c) => [c.name, c]));
  const names = Array.from(new Set([...status.cameras.map((c) => c.name), ...Object.keys(archiveCameras)])).sort();
  const rows: StorageRow[] = names.map((name) => ({
    name,
    camera: byName.get(name),
    archive: archiveCameras[name],
    storage: details.storageByCamera?.[name],
  }));
  const quotaRows: StorageRow[] =
    quotaTotal > 0
      ? [
          {
            name: "Other",
            aggregate: {
              bytes: otherBytes,
              share: percent(otherBytes, quotaTotal),
              hint: "Storage quota used outside Aerie's recordings.",
            },
          },
          {
            name: "Unused",
            aggregate: {
              bytes: unusedBytes,
              share: percent(unusedBytes, quotaTotal),
              hint: "Storage quota still unused.",
            },
          },
        ]
      : [];

  const sharePercent = (row: StorageRow): number | null => {
    if (row.aggregate) return row.aggregate.share;
    if (shareBasis <= 0) return null;
    if (row.archive) return percent(row.archive.bytes, shareBasis);
    if (row.storage && Number.isFinite(row.storage.usage_percent)) {
      return Math.min(100, Math.max(0, row.storage.usage_percent));
    }
    return null;
  };

  const retentionFacts: Fact[] = [
    { label: "Oldest recording", value: oldest ? formatWhen(oldest) : "–" },
    { label: "Latest upload", value: formatWhen(storage?.last_upload || up.last_upload) },
    { label: "Newest in memory", value: newestInMemory ? formatWhen(newestInMemory) : "–" },
    { label: "Recording days", value: count(days.length, "day") },
    {
      label: "Quota",
      value: quotaTotal > 0 ? `${size(quotaUsed)} of ${size(quotaTotal)}` : "no quota reported",
    },
    {
      label: "Deleted by retention",
      value: arc.deleted !== undefined ? `${count(arc.deleted, "recording")} · ${size(arc.deleted_bytes ?? 0)}` : "–",
    },
  ];

  const columns: ColumnsType<StorageRow> = [
    {
      title: "Camera",
      key: "camera",
      render: (_, row) =>
        row.aggregate ? (
          <Space size={4}>
            <Typography.Text strong>{row.name}</Typography.Text>
            <Tooltip title={row.aggregate.hint}>
              <Typography.Text type="secondary" aria-label={`About ${row.name}`} style={{ cursor: "help" }}>
                ⓘ
              </Typography.Text>
            </Tooltip>
          </Space>
        ) : (
          <Typography.Text strong>{row.name}</Typography.Text>
        ),
    },
    {
      title: "Recordings",
      key: "recordings",
      render: (_, row) => (row.aggregate ? "—" : row.archive?.recordings ?? 0),
    },
    {
      title: "Stored",
      key: "stored",
      render: (_, row) =>
        row.aggregate ? size(row.aggregate.bytes) : row.archive ? size(row.archive.bytes) : "–",
    },
    {
      title: "Share",
      key: "share",
      width: 180,
      render: (_, row) => {
        const p = sharePercent(row);
        if (p === null) return <Typography.Text type="secondary">–</Typography.Text>;
        const label = quotaTotal > 0 ? "share of quota" : "share of the archive";
        return (
          <Space size={8} style={{ width: "100%" }}>
            <Progress
              percent={Number(p.toFixed(1))}
              size="small"
              showInfo={false}
              style={{ width: 90, margin: 0 }}
              aria-label={`${row.name} ${label}`}
            />
            <Typography.Text style={{ fontSize: 12 }}>{p.toFixed(1)}%</Typography.Text>
          </Space>
        );
      },
    },
    {
      title: "Oldest",
      key: "oldest",
      render: (_, row) => (row.aggregate ? "—" : row.archive?.oldest ? formatWhen(row.archive.oldest) : "–"),
    },
    {
      title: "Avg bandwidth",
      key: "bandwidth",
      render: (_, row) =>
        row.aggregate
          ? "—"
          : row.storage && Number.isFinite(row.storage.bandwidth)
            ? `${row.storage.bandwidth.toFixed(1)} MB/h`
            : "–",
    },
    {
      title: "Live stream",
      key: "rate",
      render: (_, row) => (row.aggregate ? "—" : row.camera && known(row.camera.rate) ? rate(row.camera.rate) : "–"),
    },
  ];

  return (
    <div>
      <SectionHead
        title="Storage"
        count={count(arc.recordings, "recording")}
        tags={
          <>
            {storage?.name && <Tag color="geekblue">{storage.name}</Tag>}
            <Tag color={arc.supported ? "success" : "default"}>{arc.supported ? "listing supported" : "listing unsupported"}</Tag>
            {arc.supported && <Tag color={arc.ready ? "success" : "warning"}>{arc.ready ? "ready" : "not ready"}</Tag>}
          </>
        }
      />

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12} className="sys-col-stretch">
          <Card
            size="small"
            title="Storage target"
            style={{ height: "100%" }}
            styles={{ body: { display: "flex", flexDirection: "column", gap: 12 } }}
          >
            <div>
              <Typography.Text type="secondary" className="sys-label">
                Sink
              </Typography.Text>
              <div className="sys-big">
                {storage?.name || (arc.supported ? "Configured storage" : "No storage listed")}
                {storage?.detail && <small>{storage.detail}</small>}
              </div>
            </div>

            {quotaTotal > 0 && (
              <div>
                <div className="sys-trend-label" style={{ color: token.colorTextSecondary }}>
                  <span>Quota used</span>
                  <span>
                    {size(quotaUsed)} of {size(quotaTotal)}
                  </span>
                </div>
                <Progress
                  percent={Number(quotaPercent.toFixed(1))}
                  status={quotaUsedTooMuch ? "exception" : "normal"}
                  strokeColor={quotaUsedTooMuch ? token.colorError : undefined}
                  aria-label="Storage quota used"
                />
              </div>
            )}

            {hasDisk && (
              <div>
                <div className="sys-trend-label" style={{ color: token.colorTextSecondary }}>
                  <span>System disk</span>
                  <span>
                    {size(diskFree)} free of {size(diskTotal)}
                  </span>
                </div>
                <Progress
                  percent={Number(diskUsedPercent.toFixed(1))}
                  status={diskLow ? "exception" : "normal"}
                  strokeColor={diskLow ? token.colorError : token.colorInfo}
                  aria-label="System disk used"
                />
              </div>
            )}

            <Facts
              items={[
                { label: "Type", value: storage?.type || "–" },
                { label: "Name", value: storage?.name || "–" },
                { label: "Detail", value: storage?.detail || "–" },
                { label: "Sink", value: up.sink || "none" },
                { label: "Queued", value: storage?.queued ?? up.queued + up.in_flight },
                { label: "Failures", value: storage?.failures ?? up.failures },
                { label: "Last upload", value: formatWhen(storage?.last_upload || up.last_upload) },
                { label: "System disk", value: hasDisk ? `${size(diskFree)} free of ${size(diskTotal)}` : "not reported" },
              ]}
            />

            {storage?.error && (
              <Alert type="warning" showIcon message="Storage reports an error" description={storage.error} />
            )}
            {arc.last_error && arc.last_error !== storage?.error && (
              <Alert type="warning" showIcon message="The archive reports an error" description={arc.last_error} />
            )}
          </Card>
        </Col>

        <Col xs={24} xl={12} className="sys-col-stretch">
          <Card
            size="small"
            title="Recordings and retention"
            style={{ height: "100%" }}
            styles={{ body: { display: "flex", flexDirection: "column", gap: 12 } }}
          >
            <div>
              <Typography.Text type="secondary" className="sys-label">
                Archived
              </Typography.Text>
              <div className="sys-big">
                {count(arc.recordings, "recording")}
                {arc.bytes > 0 && <small>· {size(arc.bytes)}</small>}
              </div>
            </div>
            <Facts items={retentionFacts} />
            <div>
              <Typography.Text type="secondary" className="sys-label" style={{ display: "block", marginBottom: 6 }}>
                Days with recordings
              </Typography.Text>
              {details.statsApiAvailable === false ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {STATS_API_OFF}
                </Typography.Text>
              ) : details.recordingDaysError ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Recording days unavailable: {details.recordingDaysError}
                </Typography.Text>
              ) : days.length === 0 ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  No recording days reported yet.
                </Typography.Text>
              ) : (
                <div className="sys-chips">
                  {days.slice(-12).map((d) => (
                    <Tag key={d} color="processing">
                      {d}
                    </Tag>
                  ))}
                  {days.length > 12 && <Typography.Text type="secondary">+{days.length - 12} earlier</Typography.Text>}
                </div>
              )}
            </div>
            {!arc.supported && (
              <Alert
                type="info"
                showIcon
                message="Recording listing is not supported by this storage; quota and recording counts stay empty."
              />
            )}
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="By camera"
        style={{ marginTop: 16 }}
        styles={{ body: { padding: 0 } }}
        extra={
          details.storageByCameraError ? (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Average bandwidth unavailable
            </Typography.Text>
          ) : undefined
        }
      >
        <Table<StorageRow>
          rowKey={(row) => (row.aggregate ? `__${row.name}` : row.name)}
          size="small"
          columns={columns}
          dataSource={[...rows, ...quotaRows]}
          pagination={false}
          scroll={{ x: 880 }}
          locale={{ emptyText: <Empty description="No data" /> }}
        />
      </Card>
    </div>
  );
}
