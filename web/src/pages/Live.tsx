import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Col,
  ConfigProvider,
  Empty,
  Grid,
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
  ThunderboltOutlined,
  VideoCameraOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { Link, useSearchParams } from "react-router-dom";
import { useLiveCameras } from "../hooks/useLiveCameras";
import { useFullscreen } from "../hooks/useFullscreen";
import LiveCameraCard from "../components/LiveCameraCard";
import LiveCameraModal from "../components/LiveCameraModal";
import { count } from "../lib/format";
import PersonCount from "../components/PersonCount";
import { groupCameras, playableHere, prettyCameraName, tileState, type LiveCamera, type Notify, type TileState } from "../lib/live";

type Density = "compact" | "comfortable" | "large";
type Filter = "all" | "here" | "nothere";
type Layout = "list" | "grid";

// topLayerContainer keeps Ant Design popups (menus, tooltips and toasts)
// inside the browser's fullscreen element while the Live wall is fullscreen;
// otherwise popups render in document.body as usual.
function topLayerContainer(): HTMLElement {
  const el = typeof document !== "undefined" ? document.fullscreenElement : null;
  return el instanceof HTMLElement ? el : document.body;
}

// useTinyPhone is true on screens narrower than 360px, where a two-column
// camera grid would be too cramped to read.
function useTinyPhone(): boolean {
  const query = "(max-width: 359px)";
  const read = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false;
  const [tiny, setTiny] = useState(read);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(query);
    const on = () => setTiny(m.matches);
    on();
    m.addEventListener?.("change", on);
    window.addEventListener("resize", on);
    return () => {
      m.removeEventListener?.("change", on);
      window.removeEventListener("resize", on);
    };
  }, []);
  return tiny;
}

const DENSITY_KEY = "aerie-live-density";
const LAYOUT_KEY = "aerie-live-layout";
const AUTO_LIVE_KEY = "aerie-live-auto";

const readDensity = (): Density => {
  try {
    const v = localStorage.getItem(DENSITY_KEY);
    if (v === "compact" || v === "comfortable" || v === "large") return v;
  } catch {
    /* storage can be blocked */
  }
  return "comfortable";
};

const readLayout = (): Layout | undefined => {
  try {
    const v = localStorage.getItem(LAYOUT_KEY);
    if (v === "list" || v === "grid") return v;
  } catch {
    /* storage can be blocked */
  }
  return undefined;
};

const readAutoLive = (): boolean => {
  try {
    return localStorage.getItem(AUTO_LIVE_KEY) !== "off";
  } catch {
    return true;
  }
};

const columns: Record<Density, { xs: number; sm?: number; md?: number; lg?: number; xl?: number; xxl?: number }> = {
  compact: { xs: 24, sm: 12, md: 8, lg: 6, xl: 6, xxl: 4 },
  comfortable: { xs: 24, sm: 12, lg: 8, xxl: 6 },
  large: { xs: 24, lg: 12, xxl: 8 },
};

// Live is the camera wall: streams from this node, placeholders for cameras
// recorded elsewhere or disabled, and controls for filtering, auto-live,
// snapshots, layout and fullscreen. The expanded camera lives in the URL
// (`#/?camera=<name>`) so it can be linked to and Back closes it.
export default function Live() {
  const { token } = theme.useToken();
  const { cameras, groups, error, overviewError, overviewReady, loading, refresh } = useLiveCameras();
  const [searchParams, setSearchParams] = useSearchParams();
  const expanded = searchParams.get("camera") || undefined;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [density, setDensityState] = useState<Density>(readDensity);
  const [layout, setLayoutState] = useState<Layout | undefined>(readLayout);
  const [autoLive, setAutoLiveState] = useState<boolean>(readAutoLive);
  const screens = Grid.useBreakpoint();
  const tiny = useTinyPhone();
  const narrow = !screens.sm;
  // Below the width where the navigation rail gives way to a drawer, the
  // buttons sit beside the search field, within reach of a thumb.
  const touchLayout = !screens.lg;
  const effectiveLayout: Layout = tiny ? "list" : layout ?? (narrow ? "list" : "grid");
  const [messageApi, contextHolder] = message.useMessage({ getContainer: topLayerContainer });
  const shellRef = useRef<HTMLDivElement>(null);
  const liveCamera = useMemo(
    () => (expanded && cameras ? cameras.find((c) => c.name === expanded) : undefined),
    [cameras, expanded],
  );
  const liveName = liveCamera?.name;
  const modalOpen = Boolean(liveCamera);
  const { fullscreen, toggle: toggleFullscreen, exit: exitFullscreen, supportsFullScreen, error: fsError } = useFullscreen(shellRef, {
    f11: !modalOpen,
  });

  const notify = useCallback<Notify>(
    (kind, text) => {
      messageApi.open({ type: kind, content: text, key: "live-notify" });
    },
    [messageApi],
  );

  const openCamera = useCallback(
    (name?: string) => {
      const next = new URLSearchParams(searchParams);
      if (name) next.set("camera", name);
      else next.delete("camera");
      // Opening the camera adds a history entry so Back returns to the wall;
      // closing from the dialog replaces the entry instead of adding one.
      setSearchParams(next, { replace: !name });
    },
    [searchParams, setSearchParams],
  );

  // The expanded dialog, menus and tooltips are portaled overlays; a
  // fullscreen wall cannot paint them, so leave page fullscreen when a camera
  // opens (including through Back/Forward or a deep link).
  useEffect(() => {
    if (fullscreen && liveCamera) exitFullscreen();
  }, [fullscreen, liveCamera, exitFullscreen]);

  useEffect(() => {
    const previous = document.title;
    document.title = liveName ? `${prettyCameraName(liveName)} - Live - Aerie` : "Live - Aerie";
    return () => {
      document.title = previous;
    };
  }, [liveName]);

  useEffect(() => {
    if (fsError) notify("error", fsError);
  }, [fsError, notify]);

  const setDensity = (v: Density) => {
    setDensityState(v);
    try {
      localStorage.setItem(DENSITY_KEY, v);
    } catch {
      /* storage can be blocked */
    }
  };

  const setLayout = (v: Layout) => {
    setLayoutState(v);
    try {
      localStorage.setItem(LAYOUT_KEY, v);
    } catch {
      /* storage can be blocked */
    }
  };

  const setAutoLive = (v: boolean) => {
    setAutoLiveState(v);
    try {
      localStorage.setItem(AUTO_LIVE_KEY, v ? "on" : "off");
    } catch {
      /* storage can be blocked */
    }
  };

  // "f" toggles fullscreen. It stays out of the way
  // while the expanded camera dialog is actually open; an unknown camera in
  // the URL keeps the wall shortcuts working.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (modalOpen) return;
      e.preventDefault();
      toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen, toggleFullscreen]);

  const shown = useMemo(() => {
    if (!cameras) return [];
    const q = query.trim().toLowerCase();
    return cameras.filter((c) => {
      const playable = playableHere(c);
      if (filter === "here" && !playable) return false;
      if (filter === "nothere" && playable) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || prettyCameraName(c.name).toLowerCase().includes(q);
    });
  }, [cameras, filter, query]);

  const sections = useMemo(() => groupCameras(shown, groups), [shown, groups]);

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
            <Button size="small" onClick={() => void refresh()}>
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
        {error && (
          <Alert
            type="error"
            showIcon
            title="The last refresh failed"
            description={error}
            style={{ marginBottom: 16 }}
            action={
              <Button size="small" onClick={() => void refresh()}>
                Try again
              </Button>
            }
          />
        )}
        <Empty description="No cameras in the pool." style={{ padding: "48px 0" }}>
          <Link to="/settings?tab=cameras" className="live-empty-link">
            Add cameras in Settings
          </Link>
        </Empty>
      </div>
    );
  }

  const counts: Record<TileState, number> = {
    live: 0,
    connecting: 0,
    error: 0,
    elsewhere: 0,
    disabled: 0,
    unassigned: 0,
  };
  for (const c of cameras) counts[tileState(c)] += 1;
  const hereCount = counts.live + counts.connecting + counts.error;
  const notHereCount = counts.elsewhere + counts.disabled + counts.unassigned;
  const summary = [
    `${counts.live} live`,
    ...(counts.connecting > 0 ? [`${counts.connecting} connecting`] : []),
    ...(counts.error > 0 ? [`${counts.error} error`] : []),
    `${counts.elsewhere} elsewhere`,
    ...(counts.disabled > 0 ? [`${counts.disabled} disabled`] : []),
    ...(counts.unassigned > 0 ? [`${counts.unassigned} unassigned`] : []),
  ].join(" · ");
  const unknownCamera = Boolean(expanded && !liveCamera);
  const cols = { ...columns[density], xs: effectiveLayout === "grid" ? 12 : 24 };

  const wallActions = (
    <div className="live-toolbar-actions">
      <Tooltip title="Play live video on motion and show stills otherwise">
        <Button
          icon={<ThunderboltOutlined />}
          type={autoLive ? "primary" : "default"}
          aria-label="Auto live"
          aria-pressed={autoLive}
          onClick={() => setAutoLive(!autoLive)}
        >
          {!narrow && "Auto live"}
        </Button>
      </Tooltip>
      <Tooltip title="Refresh cameras and status">
        <Button
          icon={<ReloadOutlined />}
          loading={loading}
          disabled={loading}
          onClick={() => void refresh()}
          aria-label="Refresh cameras"
        />
      </Tooltip>
      {supportsFullScreen && (
        <Tooltip title={fullscreen ? "Exit fullscreen" : "Fullscreen (F)"}>
          <Button
            icon={fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            onClick={toggleFullscreen}
            aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
          />
        </Tooltip>
      )}
    </div>
  );

  const wall = (list: LiveCamera[]) => (
    <Row gutter={[16, 16]}>
      {list.map((c) => (
        <Col key={c.name} {...cols} className="live-card-col">
          <LiveCameraCard
            camera={c}
            expanded={expanded === c.name}
            autoLive={autoLive}
            overviewReady={overviewReady}
            onExpand={openCamera}
            onNotify={notify}
          />
        </Col>
      ))}
    </Row>
  );

  return (
    <ConfigProvider getPopupContainer={topLayerContainer}>
      <div ref={shellRef} className="live-shell" style={shellStyle}>
        {contextHolder}
        <div className="live-toolbar">
          <Space wrap size={8} align="center">
            <Typography.Title level={4} style={{ margin: 0 }}>
              Live
            </Typography.Title>
            <Tag icon={<VideoCameraOutlined />}>{count(cameras.length, "camera")}</Tag>
            <Typography.Text type="secondary" className="live-counts">
              <WifiOutlined /> {summary}
            </Typography.Text>
          </Space>

          <div className="live-toolbar-controls">
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Search cameras"
              aria-label="Search cameras"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="live-search"
            />
            {touchLayout && wallActions}
            <Segmented
              aria-label="Filter cameras"
              className="live-filter"
              value={filter}
              onChange={(v) => setFilter(v as Filter)}
              options={[
                { value: "all", label: `All (${cameras.length})` },
                { value: "here", label: `Here (${hereCount})` },
                { value: "nothere", label: `Not here (${notHereCount})` },
              ]}
            />
            <Segmented
              aria-label="Grid density"
              className="live-density"
              value={density}
              onChange={(v) => setDensity(v as Density)}
              options={[
                { value: "compact", label: "Compact" },
                { value: "comfortable", label: "Cozy" },
                { value: "large", label: "Large" },
              ]}
            />
            {narrow && (
              <Segmented
                aria-label="Camera layout"
                className="live-layout"
                value={effectiveLayout}
                disabled={tiny}
                onChange={(v) => setLayout(v as Layout)}
                options={[
                  { value: "list", label: "List" },
                  { value: "grid", label: "Grid" },
                ]}
              />
            )}
            {!touchLayout && wallActions}
          </div>
        </div>

        {error && (
          <Alert
            type="error"
            showIcon
            title="The last refresh failed"
            description={error}
            style={{ marginBottom: 16 }}
            action={
              <Button size="small" onClick={() => void refresh()}>
                Try again
              </Button>
            }
          />
        )}

        {overviewError && (
          <Alert
            type="warning"
            showIcon
            title="Camera status is unavailable"
            description={overviewError}
            style={{ marginBottom: 16 }}
            action={
              <Button size="small" onClick={() => void refresh()}>
                Try again
              </Button>
            }
          />
        )}

        {unknownCamera && (
          <Alert
            type="warning"
            showIcon
            className="live-unknown-camera"
            title="Camera not found"
            description={`No camera named "${expanded}" is in the pool. The camera wall is shown instead.`}
            style={{ marginBottom: 16 }}
            action={
              <Button size="small" onClick={() => openCamera(undefined)}>
                Dismiss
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
          sections.length === 0 ? (
            wall(shown)
          ) : (
            sections.map((g) => (
              <section key={g.name} className="live-group" aria-label={`Group ${g.name}`}>
                <div className="live-group-head">
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    {g.name}
                  </Typography.Title>
                  <Tag icon={<VideoCameraOutlined />}>{count(g.cameras.length, "camera")}</Tag>
                  <PersonCount count={g.persons} atLeast={g.atLeast} />
                </div>
                {wall(g.cameras)}
              </section>
            ))
          )
        )}

        {liveCamera && <LiveCameraModal camera={liveCamera} onClose={() => openCamera(undefined)} />}
      </div>
    </ConfigProvider>
  );
}
