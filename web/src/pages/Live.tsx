import { useCallback } from "react";
import { Alert, Card, Col, Empty, Row, Skeleton, Tag } from "antd";
import { api } from "../api";
import type { Camera } from "../types";
import { usePolling } from "../hooks/usePolling";
import MsePlayer from "../components/MsePlayer";

export default function Live() {
  const load = useCallback(() => api<Camera[]>("/api/cameras"), []);
  const { data: cameras, error } = usePolling(load, 15000);

  if (error) return <Alert type="error" showIcon message="The cameras cannot be read" description={error} />;
  if (!cameras) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (cameras.length === 0) return <Empty description="No cameras in the pool." />;

  return (
    <Row gutter={[16, 16]}>
      {cameras.map((c) => (
        <Col key={c.name} xs={24} sm={12} lg={8} xxl={6}>
          <Card
            size="small"
            title={c.name}
            extra={c.running_here ? <Tag color="green">here</Tag> : <Tag>on {c.owner || "another device"}</Tag>}
            styles={{ body: { padding: 0 } }}
          >
            {c.running_here ? (
              <MsePlayer camera={c.name} />
            ) : (
              <div style={{ aspectRatio: "16/9", display: "grid", placeItems: "center", background: "#0006", color: "#888" }}>
                Recorded by {c.owner || "another device"}
              </div>
            )}
          </Card>
        </Col>
      ))}
    </Row>
  );
}
