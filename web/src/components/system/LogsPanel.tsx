// LogsPanel shows recent uploads, the server's stats history and the node log.
import { Alert, Card, Empty, Progress, Space, Table, Tag, Typography, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import { count, size } from "../../lib/format";
import { formatWhen, historyFps, historyTimes, percent, relativeTime } from "../../lib/system";
import type { Overview, UploadEvent } from "../../hooks/useSystemOverview";
import { STATS_API_OFF } from "../../hooks/useSystemDetails";
import type { SystemDetails } from "../../hooks/useSystemDetails";
import Sparkline from "./Sparkline";
import { Facts, SectionHead } from "./parts";

type Props = {
  overview?: Overview;
  overviewError?: string;
  details: SystemDetails;
};

export default function LogsPanel({ overview, overviewError, details }: Props) {
  const { token } = theme.useToken();
  const uploads = overview?.uploads;
  const inProgress = uploads?.in_progress ?? [];
  const log = uploads?.log ?? [];

  const fps = historyFps(details.history);
  const latestCamera = fps.camera.length ? fps.camera[fps.camera.length - 1] : undefined;
  const latestDetect = fps.detect.length ? fps.detect[fps.detect.length - 1] : undefined;

  const columns: ColumnsType<UploadEvent> = [
    {
      title: "Time",
      key: "time",
      render: (_, e) => (
        <>
          <div>{relativeTime(e.time)}</div>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {formatWhen(e.time)}
          </Typography.Text>
        </>
      ),
    },
    {
      title: "Camera",
      key: "camera",
      render: (_, e) => <Typography.Text strong>{e.camera}</Typography.Text>,
    },
    {
      title: "Object",
      key: "object",
      render: (_, e) => (
        <span className="sys-obj-key sys-mono" title={e.key}>
          {e.key}
        </span>
      ),
    },
    { title: "Size", key: "size", render: (_, e) => size(e.size) },
    { title: "Duration", key: "duration", render: (_, e) => `${e.duration.toFixed(2)} s` },
    {
      title: "Result",
      key: "result",
      render: (_, e) => (
        <>
          <Tag color={e.ok ? "success" : "error"}>{e.ok ? "ok" : "failed"}</Tag>
          {e.attempt > 1 && (
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              attempt {e.attempt}
            </Typography.Text>
          )}
          {!e.ok && e.error && (
            <div className="sys-error-text" style={{ color: token.colorError, fontSize: 12 }}>
              {e.error}
            </div>
          )}
        </>
      ),
    },
  ];

  return (
    <div>
      <SectionHead title="Activity & logs" count={overview ? `${count(log.length, "recent upload")}` : undefined} />

      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Card size="small" title="Upload activity" style={{ width: "100%" }}>
          {!overview ? (
            <Typography.Text type="secondary">
              Upload activity is unavailable{overviewError ? `: ${overviewError}` : "."}
            </Typography.Text>
          ) : (
            <Space direction="vertical" size={14} style={{ width: "100%" }}>
              {uploads?.log && uploads.log.length > 0 && uploads.log.some((e) => !e.ok) && (
                <Alert
                  type="warning"
                  showIcon
                  message="Some recent uploads failed"
                  description={uploads.log
                    .filter((e) => !e.ok)
                    .slice(0, 3)
                    .map((e) => `${e.camera}: ${e.error || "upload failed"}`)
                    .join(" · ")}
                />
              )}

              <div>
                <Typography.Text type="secondary" className="sys-detail-title" style={{ display: "block" }}>
                  In progress
                </Typography.Text>
                {inProgress.length === 0 ? (
                  <Typography.Text type="secondary">Nothing uploading right now.</Typography.Text>
                ) : (
                  <Space direction="vertical" size={10} style={{ width: "100%" }}>
                    {inProgress.map((u) => (
                      <div key={`${u.id}-${u.key}`}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                          <Space size={6} wrap>
                            <Tag color="processing">sending</Tag>
                            <Typography.Text strong>{u.camera}</Typography.Text>
                            <Typography.Text type="secondary" className="sys-mono">
                              {u.key.split("/").pop() || u.key}
                            </Typography.Text>
                          </Space>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {size(u.sent)} of {size(u.size)}
                            {u.attempts > 1 ? ` · attempt ${u.attempts}` : ""}
                            {u.started ? ` · started ${relativeTime(u.started)}` : ""}
                          </Typography.Text>
                        </div>
                        <Progress
                          percent={Number(percent(u.sent, u.size).toFixed(1))}
                          size="small"
                          showInfo={false}
                          aria-label={`Upload progress for ${u.camera}`}
                        />
                      </div>
                    ))}
                  </Space>
                )}
              </div>

              <Table<UploadEvent>
                rowKey={(e, i) => `${e.time}-${e.key}-${i}`}
                size="small"
                columns={columns}
                dataSource={log}
                pagination={false}
                scroll={{ x: 760 }}
                locale={{ emptyText: <Empty description="No uploads yet" /> }}
              />
            </Space>
          )}
        </Card>

        <Card size="small" title="Server stats history" style={{ width: "100%" }}>
          {details.statsApiAvailable === false ? (
            <Typography.Text type="secondary">{STATS_API_OFF}</Typography.Text>
          ) : details.historyError && details.history.length === 0 ? (
            <Typography.Text type="secondary">
              Server stats history is unavailable: {details.historyError}
            </Typography.Text>
          ) : details.history.length === 0 ? (
            <Typography.Text type="secondary">
              No history samples yet. The node records one about every 15 seconds while the extended stats API is on.
            </Typography.Text>
          ) : (
            <Space direction="vertical" size={12} style={{ width: "100%" }}>
              <Facts
                items={[
                  { label: "Samples", value: details.history.length },
                  { label: "Latest camera FPS", value: latestCamera !== undefined ? latestCamera.toFixed(1) : "–" },
                  { label: "Latest motion FPS", value: latestDetect !== undefined ? latestDetect.toFixed(1) : "–" },
                  { label: "Server version", value: details.stats?.service?.version || "–" },
                ]}
              />
              <Sparkline
                series={[
                  { name: "Camera fps", values: fps.camera },
                  { name: "Motion fps", values: fps.detect, color: token.colorInfo },
                ]}
                height={64}
                times={historyTimes(details.history)}
                formatValue={(n) => `${n.toFixed(1)} fps`}
                ariaLabel="Server stats history: camera and motion frames per second"
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                From /api/stats/history: {count(details.history.length, "sample")}, oldest first.
              </Typography.Text>
            </Space>
          )}
        </Card>

        <Card size="small" title="Node log" style={{ width: "100%" }}>
          {details.statsApiAvailable === false ? (
            <Typography.Text type="secondary">{STATS_API_OFF}</Typography.Text>
          ) : details.logs ? (
            <>
              {details.logs.lines.length === 0 ? (
                <Typography.Text type="secondary">The node returned an empty log.</Typography.Text>
              ) : (
                <pre
                  className="sys-log-pre"
                  tabIndex={0}
                  role="region"
                  aria-label="Node log"
                  style={{ background: token.colorFillQuaternary, color: token.colorText, border: `1px solid ${token.colorBorderSecondary}` }}
                >
                  {details.logs.lines.join("\n")}
                </pre>
              )}
              <Typography.Text type="secondary" style={{ display: "block", marginTop: 8, fontSize: 12 }}>
                {count(details.logs.totalLines, "line")} from /api/logs/aerie. Aerie writes its log to standard error; this is what the API exposes.
              </Typography.Text>
            </>
          ) : (
            <Typography.Text type="secondary">
              The node log is unavailable{details.logsError ? `: ${details.logsError}` : "."}
            </Typography.Text>
          )}
        </Card>
      </Space>
    </div>
  );
}
