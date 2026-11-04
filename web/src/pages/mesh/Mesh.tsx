// The Mesh page: summary tiles, the interactive wire map, one card per node
// and the Links, Cameras, Queues, Uploads and Upload log tables.
import { useEffect } from "react";
import { Alert, Button, Card, Col, Row, Skeleton, Typography } from "antd";
import {
  CloudUploadOutlined,
  ClusterOutlined,
  ReloadOutlined,
  VideoCameraOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { countOf, rate } from "./format";
import MeshMap from "./MeshMap";
import MeshTables from "./MeshTables";
import NodeCards from "./NodeCards";
import { summarize } from "./tracking";
import type { Overview } from "./types";
import { useMeshOverview } from "./useMeshOverview";
import "./mesh.css";

const POLL_LABEL = "Refreshes every 2 seconds.";

export default function Mesh() {
  const { overview, tracking, error, loading, reloading, reload } = useMeshOverview();
  const now = Date.now();

  // The tab title matches the static Mesh page, restoring the shell title on
  // unmount. StrictMode remounts still end with the Mesh title because the
  // effect runs again after its cleanup.
  useEffect(() => {
    const previous = document.title;
    document.title = "Mesh - Aerie";
    return () => {
      document.title = previous;
    };
  }, []);
  const busy = loading || reloading;

  return (
    <div className="mesh-page" aria-busy={busy}>
      <div className="mesh-head">
        <div>
          <Typography.Title level={1} className="mesh-page-title">
            Mesh
          </Typography.Title>
          <Typography.Text type="secondary">
            Cameras, devices, storage and uploads at a glance. {POLL_LABEL}
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={busy} onClick={reload} aria-label="Refresh now">
          Refresh
        </Button>
      </div>

      {!overview ? (
        error ? (
          <>
            <Alert
              type="error"
              showIcon
              message="Aerie does not answer. Trying again…"
              description={error}
              action={
                <Button size="small" onClick={reload}>
                  Try again
                </Button>
              }
            />
            <div aria-hidden="true">
              <Skeleton active paragraph={{ rows: 6 }} />
            </div>
          </>
        ) : (
          <>
            <p role="status" aria-live="polite" className="mesh-loading-label">
              Loading…
            </p>
            <div aria-hidden="true">
              <Skeleton active paragraph={{ rows: 8 }} />
            </div>
          </>
        )
      ) : (
        <>
          {error && (
            <Alert
              type="warning"
              showIcon
              message="Aerie does not answer. Trying again…"
              description={`${error} Showing the last answer received.`}
            />
          )}

          <SummaryTiles overview={overview} />

          <Card
            size="small"
            className="mesh-map-card"
            role="region"
            aria-labelledby="mesh-map-title"
            title={
              <Typography.Title id="mesh-map-title" level={2} className="mesh-section-title">
                Wire map
              </Typography.Title>
            }
            extra={
              <Typography.Text type="secondary" className="mesh-hint">
                Click a device to focus its wires
              </Typography.Text>
            }
          >
            <MeshMap overview={overview} lost={[...tracking.gone.values()]} now={now} />
          </Card>

          <section aria-labelledby="mesh-devices-title">
            <div className="mesh-section-head">
              <Typography.Title id="mesh-devices-title" level={2} className="mesh-section-heading">
                Devices
              </Typography.Title>
              <Typography.Text type="secondary">{countOf(overview.nodes.length, "device")}</Typography.Text>
            </div>
            <NodeCards overview={overview} tracking={tracking} now={now} />
          </section>

          <MeshTables overview={overview} now={now} />

          {!overview.mesh && (
            <Alert
              className="mesh-alone"
              type="info"
              showIcon
              message="This device works alone."
              description={
                <span>
                  To share the cameras, run Aerie on another computer or Android phone on this network, and give both{" "}
                  <code>mesh: {"{enabled: true, secret: …}"}</code> with the same secret. If one fails, the others take
                  over its cameras.
                </span>
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function SummaryTiles({ overview }: { overview: Overview }) {
  const s = summarize(overview);
  const tiles = [
    {
      key: "devices",
      tone: "teal",
      icon: <ClusterOutlined />,
      value: String(s.devices),
      label: s.devices === 1 ? "device" : "devices",
    },
    {
      key: "recording",
      tone: "blue",
      icon: <VideoCameraOutlined />,
      value: `${s.live} of ${s.want}`,
      label: "cameras recording",
    },
    {
      key: "video",
      tone: "green",
      icon: <WifiOutlined />,
      value: rate(s.videoRate),
      label: "camera video",
    },
    {
      key: "upload",
      tone: "amber",
      icon: <CloudUploadOutlined />,
      value: rate(s.uploadRate),
      label: `to ${s.storageName}`,
    },
  ];

  return (
    <Row gutter={[12, 12]} className="mesh-summary" aria-label="Summary">
      {tiles.map((t) => (
        <Col key={t.key} xs={12} lg={6}>
          <Card size="small" className={`mesh-tile mesh-tile-${t.tone}`}>
            <div className="mesh-tile-body">
              <span className="mesh-tile-icon" aria-hidden="true">
                {t.icon}
              </span>
              <div>
                <div className="mesh-tile-value">{t.value}</div>
                <div className="mesh-tile-label">{t.label}</div>
              </div>
            </div>
          </Card>
        </Col>
      ))}
    </Row>
  );
}
