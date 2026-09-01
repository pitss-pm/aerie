import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Col,
  Empty,
  Input,
  Row,
  Segmented,
  Skeleton,
  Space,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
} from "antd";
import {
  FullscreenExitOutlined,
  FullscreenOutlined,
  ReloadOutlined,
  SearchOutlined,
  VideoCameraOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { useLiveCameras } from "../hooks/useLiveCameras";
import { useFullscreen } from "../hooks/useFullscreen";
import LiveCameraCard from "../components/LiveCameraCard";
import LiveCameraModal from "../components/LiveCameraModal";
import { count } from "../lib/format";
import type { Notify } from "../lib/live";

type Density = "compact" | "comfortable" | "large";
type Filter = "all" | "here" | "elsewhere";

const DENSITY_KEY = "aerie-live-density";

const readDensity = (): Density => {
  try {
    const v = localStorage.getItem(DENSITY_KEY);
    if (v === "compact" || v === "comfortable" || v === "large") return v;
  } catch {
    /* storage can be blocked */
  }
  return "comfortable";
};

const columns: Record<Density, { xs: number; sm?: number; md?: number; lg?: number; xl?: number; xxl?: number }> = {
  compact: { xs: 24, sm: 12, md: 8, lg: 6, xl: 6, xxl: 4 },
  comfortable: { xs: 24, sm: 12, lg: 8, xxl: 6 },
  large: { xs: 24, lg: 12, xxl: 8 },
};

// Live is the camera wall: streams from this node, placeholders for cameras
// recorded elsewhere, and controls for filtering, snapshots and fullscreen.
export default function Live() {
  const { token } = theme.useToken();
  const { cameras, error, reload } = useLiveCameras();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [density, setDensityState] = useState<Density>(readDensity);
  const [expanded, setExpanded] = useState<string>();
  const [messageApi, contextHolder] = message.useMessage();
  const shellRef = useRef<HTMLDivElement>(null);
  const { fullscreen, toggle: toggleFullscreen } = useFullscreen(shellRef);

  const notify = useCallback<Notify>(
    (kind, text) => {
      messageApi.open({ type: kind, content: text, key: "live-notify" });
    },
    [messageApi],
  );

  const setDensity = (v: Density) => {
    setDensityState(v);
    try {
      localStorage.setItem(DENSITY_KEY, v);
    } catch {
      /* storage can be blocked */
    }
  };

  // "f" toggles fullscreen, like the static UI. It stays out of the way
  // while the expanded camera dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (expanded) return;
      e.preventDefault();
      toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, toggleFullscreen]);

  const shown = useMemo(() => {
    if (!cameras) return [];
    const q = query.trim().toLowerCase();
    return cameras.filter((c) => {
      if (filter === "here" && !c.running_here) return false;
      if (filter === "elsewhere" && c.running_here) return false;
      return !q || c.name.toLowerCase().includes(q);
    });
  }, [cameras, filter, query]);

  const shellStyle = fullscreen
    ? { background: token.colorBgLayout, padding: 16, overflow: "auto", height: "100vh", boxSizing: "border-box" as const }
    : undefined;

  if (error && cameras === undefined) {
    return (
      <div ref={shellRef} className="live-shell" style={shellStyle}>
        {contextHolder}
        <Alert
          type="error"
          showIcon
          title="The cameras cannot be read"
          description={error}
          action={
            <Button size="small" onClick={reload}>
              Try again
            </Button>
          }
        />
      </div>
    );
  }

  if (!cameras) {
    return (
      <div ref={shellRef} className="live-shell" style={shellStyle}>
        {contextHolder}
        <Skeleton active paragraph={{ rows: 4 }} />
      </div>
    );
  }

  if (cameras.length === 0) {
    return (
      <div ref={shellRef} className="live-shell" style={shellStyle}>
        {contextHolder}
        {error && <Alert type="error" showIcon title="The last refresh failed" description={error} style={{ marginBottom: 16 }} />}
        <Empty description="No cameras in the pool." style={{ padding: "48px 0" }}>
          <Button href="/aerie/#/settings?tab=cameras">Add cameras in Settings</Button>
        </Empty>
      </div>
    );
  }

  const hereCount = cameras.filter((c) => c.running_here).length;
  const elsewhereCount = cameras.length - hereCount;
  const live = cameras.find((c) => c.name === expanded);

  return (
    <div ref={shellRef} className="live-shell" style={shellStyle}>
      {contextHolder}
      <div className="live-toolbar">
        <Space wrap size={8} align="center">
          <Typography.Title level={4} style={{ margin: 0 }}>
            Live
          </Typography.Title>
          <Tag icon={<VideoCameraOutlined />}>{count(cameras.length, "camera")}</Tag>
          <Typography.Text type="secondary">
            <WifiOutlined /> {hereCount} live here{elsewhereCount > 0 ? ` · ${elsewhereCount} elsewhere` : ""}
          </Typography.Text>
        </Space>

        <Space wrap size={8} className="live-toolbar-controls">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Search cameras"
            aria-label="Search cameras"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 180 }}
          />
          <Segmented
            aria-label="Filter cameras"
            value={filter}
            onChange={(v) => setFilter(v as Filter)}
            options={[
              { value: "all", label: `All (${cameras.length})` },
              { value: "here", label: `Here (${hereCount})` },
              { value: "elsewhere", label: `Elsewhere (${elsewhereCount})` },
            ]}
          />
          <Segmented
            aria-label="Grid density"
            value={density}
            onChange={(v) => setDensity(v as Density)}
            options={[
              { value: "compact", label: "Compact" },
              { value: "comfortable", label: "Cozy" },
              { value: "large", label: "Large" },
            ]}
          />
          <Tooltip title="Refresh cameras">
            <Button icon={<ReloadOutlined />} onClick={reload} aria-label="Refresh cameras" />
          </Tooltip>
          <Tooltip title={fullscreen ? "Exit fullscreen" : "Fullscreen (F)"}>
            <Button
              icon={fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
              onClick={toggleFullscreen}
              aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            />
          </Tooltip>
        </Space>
      </div>

      {error && (
        <Alert
          type="error"
          showIcon
          title="The last refresh failed"
          description={error}
          style={{ marginBottom: 16 }}
          action={
            <Button size="small" onClick={reload}>
              Try again
            </Button>
          }
        />
      )}

      {shown.length === 0 ? (
        <Empty description="No cameras match the filters." style={{ padding: "48px 0" }}>
          <Button
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            Clear filters
          </Button>
        </Empty>
      ) : (
        <Row gutter={[16, 16]}>
          {shown.map((c) => (
            <Col key={c.name} {...columns[density]}>
              <LiveCameraCard camera={c} expanded={expanded === c.name} onExpand={setExpanded} onNotify={notify} />
            </Col>
          ))}
        </Row>
      )}

      {live && <LiveCameraModal camera={live} onClose={() => setExpanded(undefined)} onNotify={notify} />}
    </div>
  );
}
