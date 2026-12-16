// The System page: this node's health, memory, upload, archive, buffer,
// resource history, cameras, mesh, storage and logs, with deep-linkable
// sections (see useSystemView).
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Alert, Button, Card, Col, Progress, Row, Segmented, Skeleton, Space, Switch, Tag, Typography, theme } from "antd";
import { useInRouterContext } from "react-router-dom";
import {
  ClockCircleOutlined,
  ClusterOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  ReloadOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { clock, count, rate, size } from "../lib/format";
import { cameraFps, formatDuration, formatWhen, historyFps, historyTimes, known, percent, storageOldest } from "../lib/system";
import { useSystemStatus } from "../hooks/useSystemStatus";
import { useSystemOverview } from "../hooks/useSystemOverview";
import { STATS_API_OFF, useSystemDetails } from "../hooks/useSystemDetails";
import { useSystemSeries } from "../hooks/useSystemSeries";
import type { SystemSample } from "../hooks/useSystemSeries";
import { useSystemView } from "../hooks/useSystemView";
import type { SystemView } from "../hooks/useSystemView";
import { useRouteLocationKey } from "../hooks/useRouteLocationKey";
import Sparkline from "../components/system/Sparkline";
import type { SparkSeries } from "../components/system/Sparkline";
import CamerasPanel from "../components/system/CamerasPanel";
import MeshPanel from "../components/system/MeshPanel";
import StoragePanel from "../components/system/StoragePanel";
import LogsPanel from "../components/system/LogsPanel";
import { Facts } from "../components/system/parts";
import type { Fact } from "../components/system/parts";
import "../components/system/system.css";

function ChartTile({
  label,
  value,
  sub,
  series,
  emptyText,
  times,
  formatValue,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
  series: SparkSeries[];
  emptyText?: string;
  times?: number[];
  formatValue?: (n: number) => string;
}) {
  const { token } = theme.useToken();
  return (
    <div className="sys-chart-tile" style={{ background: token.colorFillQuaternary }}>
      <div className="sys-chart-head">
        <span className="sys-chart-label">{label}</span>
        <span className="sys-chart-value">{value}</span>
      </div>
      <Sparkline
        series={series}
        height={44}
        ariaLabel={`${label} over time`}
        emptyText={emptyText}
        times={times}
        formatValue={formatValue}
        spanLabel="last 5 min"
      />
      {sub && (
        <div className="sys-chart-sub" style={{ color: token.colorTextTertiary }}>
          {sub}
        </div>
      )}
    </div>
  );
}

// The spacing kept between the sticky section nav and the section it jumps to.
// It must match the scroll-margin-top in system.css (nav height + 14px).
const SECTION_GAP = 14;

function cpuHeadline(
  latest: SystemSample | undefined,
  machine: number | null,
  own: number | null,
  hasSamples: boolean,
  overviewGone: boolean,
): { value: string; sub: string } {
  const cpu = latest ? latest.cpu : machine;
  const ownRate = latest ? latest.own : own;
  if (cpu !== null && cpu !== undefined) {
    return {
      value: `${cpu.toFixed(0)}% machine`,
      sub: `Aerie ${ownRate !== null && ownRate !== undefined ? `${ownRate.toFixed(1)}%` : "–"}`,
    };
  }
  if (ownRate !== null && ownRate !== undefined) {
    return {
      value: `${ownRate.toFixed(1)}% Aerie`,
      sub: hasSamples ? "Aerie's share · machine CPU not measured" : "Aerie's share",
    };
  }
  if (overviewGone) return { value: "–", sub: "overview unavailable" };
  return { value: "–", sub: hasSamples ? "not measured on this platform" : "waiting for samples" };
}

function rangeLine(latest: number | null | undefined, knownRate: number | null | undefined, format: (n: number) => string): string {
  const n = latest ?? knownRate;
  return n !== null && n !== undefined ? format(n) : "–";
}

const VIEW_TITLES: Record<SystemView, string> = {
  overview: "General Stats - Aerie",
  cameras: "Cameras Stats - Aerie",
  mesh: "Mesh - Aerie",
  storage: "Storage Stats - Aerie",
  logs: "Logs - Aerie",
};

function SystemPage({ locationKey }: { locationKey?: string }) {
  const { token } = theme.useToken();
  const [live, setLive] = useState(true);
  const every = live ? 5000 : 0;
  const {
    status,
    health,
    updatedAt,
    error,
    loading,
    refreshing: statusRefreshing,
    reload: reloadStatus,
  } = useSystemStatus(every);
  const {
    overview,
    error: overviewError,
    loading: overviewLoading,
    refreshing: overviewRefreshing,
    reload: reloadOverview,
  } = useSystemOverview(every);
  const {
    details,
    loading: detailsLoading,
    refreshing: detailsRefreshing,
    reload: reloadDetails,
  } = useSystemDetails(every);
  const { view, camera, setView, toggleCamera, replaceQuery } = useSystemView(locationKey);
  const samples = useSystemSeries(status, overview, 60, overviewError);

  const ready = !!status;
  const meshOn = !!status?.mesh;
  const activeView: SystemView = view === "mesh" && !meshOn ? "overview" : view;
  const originalTitle = useRef<string | undefined>(undefined);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const navScrollRef = useRef<HTMLDivElement | null>(null);
  const alignedView = useRef<SystemView | null>(null);
  const [navEdges, setNavEdges] = useState({ left: false, right: false });

  // Deep links and Back must wait for the data that sets the height above the
  // target (status, overview and the optional details) before placing it.
  const dataSettled = ready && !overviewLoading && !detailsLoading;

  const reducedMotion = () =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const scrollToSection = (target: SystemView, behavior?: ScrollBehavior) => {
    const el = document.getElementById(`system-${target}`);
    if (!el?.scrollIntoView) return;
    const mode = behavior ?? (reducedMotion() ? "auto" : "smooth");
    el.scrollIntoView({ behavior: mode, block: "start" });
  };

  // The shared header is transparent at the top of a page; on this long page
  // give it a solid surface while System is mounted so scrolled content does
  // not show through it. The pane loses its own padding so the sticky section
  // nav can sit flush under the header; the page carries the padding instead.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".header");
    const pane = document.querySelector<HTMLElement>(".app-content");
    header?.classList.add("sys-header-solid");
    pane?.classList.add("sys-pane");
    return () => {
      header?.classList.remove("sys-header-solid");
      pane?.classList.remove("sys-pane");
    };
  }, []);

  const updateNavEdges = () => {
    const scroller = navScrollRef.current;
    if (!scroller) return;
    const left = scroller.scrollLeft > 1;
    const right = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1;
    setNavEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };

  // Keep the selected section tab visible in the horizontal phone nav.
  useEffect(() => {
    if (!ready) return;
    const scroller = navScrollRef.current;
    if (!scroller) return;
    const active = scroller.querySelector<HTMLElement>(".ant-segmented-item-selected");
    if (active) {
      const box = scroller.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      if (box.width > 0 && item.width > 0) {
        const pad = 24;
        if (item.left < box.left) scroller.scrollLeft -= box.left - item.left + pad;
        else if (item.right > box.right) scroller.scrollLeft += item.right - box.right + pad;
      }
    }
    updateNavEdges();
  }, [activeView, ready]);

  useEffect(() => {
    if (!ready) return;
    const scroller = navScrollRef.current;
    if (!scroller) return;
    updateNavEdges();
    scroller.addEventListener("scroll", updateNavEdges, { passive: true });
    window.addEventListener("resize", updateNavEdges);
    return () => {
      scroller.removeEventListener("scroll", updateNavEdges);
      window.removeEventListener("resize", updateNavEdges);
    };
  }, [ready]);

  // While an initial deep link settles, keep the target under the nav if the
  // page height changes (for example a late answer changes a section's
  // height). Stop as soon as the user scrolls on their own.
  const watchAlignment = (target: SystemView) => {
    if (typeof window === "undefined") return () => {};
    const root = pageRef.current;
    const pane = root?.closest<HTMLElement>(".app-content") ?? null;
    let stopped = false;
    let selfScroll = false;
    let frame = 0;
    let timer: number | undefined;
    let settleTimer: number | undefined;
    let observer: ResizeObserver | undefined;
    let lastTop = pane?.scrollTop ?? 0;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      observer?.disconnect();
      pane?.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", onKey);
      if (timer !== undefined) window.clearTimeout(timer);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    };
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) stop();
    };
    // Any scroll we did not make ourselves means the user moved away: stop.
    const onScroll = () => {
      if (!pane || selfScroll) return;
      if (Math.abs(pane.scrollTop - lastTop) > 2) stop();
    };
    const realign = () => {
      if (stopped) return;
      const el = document.getElementById(`system-${target}`);
      const nav = navRef.current;
      if (!el || !nav) return;
      const gap = el.getBoundingClientRect().top - nav.getBoundingClientRect().bottom;
      if (Math.abs(gap - SECTION_GAP) > 2) {
        selfScroll = true;
        scrollToSection(target, "auto");
        lastTop = pane?.scrollTop ?? lastTop;
        selfScroll = false;
      }
    };
    if (root && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
        frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(realign) : 0;
        if (!frame) realign();
      });
      observer.observe(root);
    }
    pane?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", onKey);
    // Re-check once the page-in animation (250ms) has finished, since its
    // transform can skew the first scrollIntoView by a pixel or two.
    settleTimer = window.setTimeout(realign, 350);
    timer = window.setTimeout(stop, 3000);
    return stop;
  };

  useEffect(() => {
    if (!dataSettled) return;
    if (alignedView.current === activeView) return;
    const first = alignedView.current === null;
    alignedView.current = activeView;
    // Initial placement is instant; clicking a section animates (unless the
    // user prefers reduced motion).
    scrollToSection(activeView, first ? "auto" : undefined);
    if (!first) return;
    const stop = watchAlignment(activeView);
    return stop;
  }, [activeView, dataSettled]);

  // A standalone node has no Mesh view: canonicalise a deep link to it.
  useEffect(() => {
    if (ready && !meshOn && view === "mesh") replaceQuery({ view: "overview" });
  }, [ready, meshOn, view, replaceQuery]);

  // Per-view document title, restoring the shell's title on unmount.
  useEffect(() => {
    if (originalTitle.current === undefined) originalTitle.current = document.title;
    document.title = VIEW_TITLES[activeView];
  }, [activeView]);
  useEffect(
    () => () => {
      if (originalTitle.current !== undefined) document.title = originalTitle.current;
    },
    [],
  );

  if (!status) {
    return (
      <>
        {error && <Alert type="error" showIcon message="The node's status cannot be read" description={error} style={{ marginBottom: 16 }} />}
        <Skeleton active paragraph={{ rows: 6 }} />
      </>
    );
  }

  const mem = status.memory;
  const memPercent = percent(mem.used, mem.budget);
  const memHigh = memPercent > 90;
  const up = status.upload;
  const arc = status.archive;
  const rings = status.cameras.flatMap((c) => (c.buffer ? [c.buffer] : []));
  const segments = rings.reduce((n, b) => n + b.segments, 0);
  const pendingBytes = rings.reduce((n, b) => n + b.pending_bytes, 0);
  const pendingSegments = rings.reduce((n, b) => n + b.pending_segments, 0);
  const quotaPercent = percent(arc.quota_used ?? 0, arc.quota_total);
  const archivedOldest = storageOldest(arc.cameras);

  const self = overview?.nodes?.find((n) => n.self);
  const selfLoad = self?.load ?? undefined;
  const members = status.mesh?.members ?? [];
  const leaderId = meshOn
    ? (overview?.nodes?.find((n) => n.leader)?.id ?? [...members].sort((a, b) => a.id.localeCompare(b.id))[0]?.id)
    : undefined;
  const selfDraining = !!self?.draining || !!members.find((m) => m.self)?.draining;
  const version = details.version || details.stats?.service?.version || undefined;
  const uptimeSeconds = details.stats?.service?.uptime ?? self?.up;
  const busy = loading || overviewLoading || detailsLoading || statusRefreshing || overviewRefreshing || detailsRefreshing;
  const latest = samples.length ? samples[samples.length - 1] : undefined;
  // A failed overview leaves the poller holding its last answer; never present
  // that stale snapshot (or its load counters) as current.
  const usableOverview = overviewError ? undefined : overview;
  const overviewGone = !!overviewError || (!overview && samples.length > 0);
  const uploadError = usableOverview?.storage?.error || undefined;
  const lastUpload = usableOverview?.storage?.last_upload || up.last_upload;
  const fpsHistory = historyFps(details.history);
  const currentFps = latest?.fps ?? cameraFps(status.cameras);
  const streamingHere = status.cameras.filter((c) => c.running_here).length;
  const localRuntimeCameras = status.cameras.filter((c) => c.runtime).length;
  const cameraEmptyText =
    samples.length === 0
      ? status.cameras.length
        ? "Waiting for samples"
        : "No cameras in the pool"
      : status.cameras.length === 0
        ? "No cameras in the pool"
        : localRuntimeCameras === 0
          ? "No cameras streaming here"
          : "Waiting for samples";

  const reloadAll = () => {
    reloadStatus();
    reloadOverview();
    reloadDetails();
  };

  const times = samples.map((s) => s.at);
  const cameraHistoryNote =
    details.statsApiAvailable === false
      ? STATS_API_OFF
      : details.historyError && details.history.length === 0
        ? `Server stats history is unavailable: ${details.historyError}`
        : undefined;

  const views: { key: SystemView; icon: ReactNode; label: ReactNode }[] = [
    { key: "overview", icon: <DashboardOutlined />, label: "Overview" },
    { key: "cameras", icon: <VideoCameraOutlined />, label: `Cameras ${status.cameras.length}` },
    ...(meshOn ? [{ key: "mesh" as const, icon: <ClusterOutlined />, label: `Mesh ${members.length}` }] : []),
    { key: "storage", icon: <DatabaseOutlined />, label: `Storage ${arc.recordings}` },
    { key: "logs", icon: <FileTextOutlined />, label: "Logs" },
  ];
  const nodeFacts: Fact[] = overview
    ? [
        { label: "Platform", value: self?.platform || "unknown" },
        { label: "Uptime", value: known(uptimeSeconds) ? formatDuration(uptimeSeconds) : "–" },
        { label: "Weight", value: self?.weight ?? "–" },
        { label: "Pool", value: `v${overview.pool_version}` },
        { label: "Clients / viewers", value: selfLoad ? `${selfLoad.clients ?? 0} / ${selfLoad.viewers ?? 0}` : "–" },
        {
          label: "Mode",
          value: meshOn ? `${count(members.length, "member")}${leaderId ? ` · leader ${leaderId}` : ""}` : "standalone",
        },
        { label: "Discovery", value: `${overview.discovery.auto ? "auto" : "manual"} · ${overview.discovery.found} found · ${overview.discovery.added} added` },
        { label: "API version", value: version || "unavailable" },
        {
          label: "Stats history",
          value:
            details.statsApiAvailable === false || details.historyError
              ? "unavailable"
              : details.history.length
                ? count(details.history.length, "sample")
                : "none yet",
        },
        {
          label: "System disk",
          value:
            known(selfLoad?.disk_total) && selfLoad!.disk_total! > 0
              ? `${size(selfLoad!.disk_free ?? 0)} free of ${size(selfLoad!.disk_total!)}`
              : "not reported",
        },
        {
          label: "Traffic since start",
          value: selfLoad ? `↓ ${size(selfLoad.received ?? 0)} · ↑ ${size(selfLoad.sent ?? 0)}` : "–",
        },
        { label: "Memory held", value: selfLoad && known(selfLoad.mem_used) ? size(selfLoad.mem_used!) : "–" },
      ]
    : [];

  const cpu = cpuHeadline(
    overviewGone ? undefined : latest,
    overviewGone || !known(selfLoad?.cpu) ? null : selfLoad!.cpu!,
    overviewGone || !known(selfLoad?.own) ? null : selfLoad!.own!,
    samples.length > 0,
    overviewGone,
  );
  const netIn = overviewGone ? null : latest?.netIn ?? null;
  const netOut = overviewGone ? null : latest?.netOut ?? null;
  const netWhole = latest?.netWhole ?? true;
  const netKnown = netIn !== null || netOut !== null;
  const diskRead = overviewGone ? null : latest?.diskRead ?? null;
  const diskWrite = overviewGone ? null : latest?.diskWrite ?? null;
  const diskKnown = diskRead !== null || diskWrite !== null;
  const waitingText = samples.length ? "Not measured yet" : "Waiting for samples";
  const counterEmptyText = overviewGone ? "Overview unavailable" : waitingText;
  const counterSub = overviewGone ? "overview unavailable" : samples.length ? "not measured on this platform" : "waiting for samples";

  return (
    <div ref={pageRef} className="sys-page" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div id="system-overview" className="sys-section">
        <Card className="sys-hero-card" styles={{ body: { padding: "18px 20px" } }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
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
            {version && <Tag color="geekblue">{version.startsWith("v") ? version : `v${version}`}</Tag>}
            {known(uptimeSeconds) && (
              <Tag icon={<ClockCircleOutlined />}>up {formatDuration(uptimeSeconds)}</Tag>
            )}
            {meshOn ? (
              <Tag color="processing">mesh · {count(members.length, "device")}</Tag>
            ) : (
              <Tag>standalone</Tag>
            )}
            {meshOn && leaderId && <Tag color="gold">leader: {leaderId}</Tag>}
            {meshOn && selfDraining && <Tag color="warning">draining</Tag>}
            <Typography.Text type="secondary" className="sys-updated">
              {updatedAt ? `Last refreshed: ${clock(updatedAt.getTime() / 1000)}` : "Waiting for the first update"}
            </Typography.Text>
            <Space wrap style={{ marginLeft: "auto" }}>
              <Switch
                checkedChildren="Live"
                unCheckedChildren="Paused"
                checked={live}
                onChange={setLive}
                aria-label="Refresh every 5 seconds"
              />
              <Button
                icon={<ReloadOutlined />}
                loading={busy}
                disabled={busy}
                aria-busy={busy}
                onClick={reloadAll}
                aria-label="Refresh now"
              />
              <Button href="/metrics" target="_blank" rel="noreferrer">
                Prometheus
              </Button>
            </Space>
          </div>
        </Card>
      </div>

      {error && <Alert type="error" showIcon message="The last refresh failed" description={error} />}
      {overviewError && (
        <Alert type="warning" showIcon message="The node overview cannot be read" description={overviewError} />
      )}
      {details.statsApiAvailable === false && (
        <Alert
          type="info"
          showIcon
          message="Extended stats API is off on this node"
          description="Not available – extended stats API is off for version, server stats history, recording days, per-camera storage and the node log. Aerie's own status and overview are unaffected."
        />
      )}

      <nav
        ref={navRef}
        className={`sys-nav${navEdges.left ? " sys-nav-more-left" : ""}${navEdges.right ? " sys-nav-more-right" : ""}`}
        aria-label="System sections"
        onClick={(e) => {
          // The radio input covers the item, so the label's own click handler
          // never fires; catch the bubbled click and scroll back when the
          // active section is picked again.
          const item = (e.target as HTMLElement).closest(".ant-segmented-item");
          if (!item) return;
          const items = Array.from(e.currentTarget.querySelectorAll(".ant-segmented-item"));
          const picked = views[items.indexOf(item)];
          if (picked && picked.key === activeView) scrollToSection(picked.key);
        }}
      >
        <div className="sys-nav-scroll" ref={navScrollRef}>
          <Segmented
            value={activeView}
            onChange={(value) => setView(value as SystemView)}
            options={views.map((v) => ({
              value: v.key,
              label: (
                <span className="sys-seg-label">
                  {v.icon} {v.label}
                </span>
              ),
            }))}
          />
        </div>
      </nav>

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} xl={6} className="sys-col-stretch">
          <Card
            size="small"
            title="Memory"
            style={{ height: "100%" }}
            styles={{ body: { display: "flex", flexDirection: "column", gap: 10 } }}
            extra={
              <Space size={4}>
                {mem.pressure && <Tag color="warning">pressure</Tag>}
                <Tag>{mem.source || "unknown"}</Tag>
              </Space>
            }
          >
            <div>
              <Typography.Text type="secondary" className="sys-label">
                Used of budget
              </Typography.Text>
              <div className="sys-big">
                {size(mem.used)} <small>of {size(mem.budget)}</small>
              </div>
            </div>
            <div className="sys-progress-row">
              <Progress
                percent={Number(memPercent.toFixed(1))}
                status={memHigh ? "exception" : "normal"}
                strokeColor={memHigh ? token.colorError : token.colorSuccess}
                showInfo={false}
                aria-label="Memory used of its budget"
              />
              <span className="sys-pct" style={{ color: memHigh ? token.colorError : token.colorTextSecondary }}>
                {memPercent.toFixed(1)}%
              </span>
            </div>
            <Facts
              items={[
                { label: "Limits", value: `${size(mem.min)} – ${size(mem.max)}`, wide: true },
                {
                  label: "System memory",
                  value: mem.system_total > 0 ? `${size(mem.system_available)} free of ${size(mem.system_total)}` : "not reported",
                  wide: true,
                },
                {
                  label: "Go heap",
                  value: `${size(mem.go_heap_in_use)}${mem.go_memory_limit > 0 ? ` of ${size(mem.go_memory_limit)}` : ""}`,
                  wide: true,
                },
                { label: "Pressure", value: mem.pressure ? "short of memory" : "none", wide: true },
              ]}
            />
            <div className="sys-trend">
              <div className="sys-trend-label" style={{ color: token.colorTextSecondary }}>
                <span>Usage over time</span>
                <span>{latest ? `${latest.memPercent.toFixed(1)}%` : "–"}</span>
              </div>
              <Sparkline
                series={[{ name: "Memory", values: samples.map((s) => s.memPercent) }]}
                height={40}
                ariaLabel="Memory usage trend"
                emptyText="Waiting for samples"
                times={times}
                formatValue={(n) => `${n.toFixed(1)}%`}
                spanLabel="last 5 min"
              />
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} xl={6} className="sys-col-stretch">
          <Card
            size="small"
            title="Upload"
            style={{ height: "100%" }}
            styles={{ body: { display: "flex", flexDirection: "column", gap: 10 } }}
            extra={
              uploadError ? (
                <Tag color="error">failing</Tag>
              ) : up.sink ? (
                <Tag>{up.sink}</Tag>
              ) : undefined
            }
          >
            <div>
              <Typography.Text type="secondary" className="sys-label">
                Current rate
              </Typography.Text>
              <div className="sys-big">
                {known(selfLoad?.upload) ? rate(selfLoad!.upload!) : "–"} <small>to storage</small>
              </div>
            </div>
            <Facts
              items={[
                { label: "Sink", value: up.sink || "none", wide: true },
                { label: "Queued", value: up.queued },
                { label: "In flight", value: up.in_flight },
                { label: "Uploaded", value: up.uploaded },
                { label: "Bytes", value: size(up.bytes) },
                { label: "Failures", value: up.failures, wide: true },
                { label: "Last upload", value: formatWhen(up.last_upload), wide: true },
              ]}
            />
            {uploadError && (
              <Alert type="warning" showIcon message="Uploads are failing" description={uploadError} />
            )}
            <div className="sys-trend">
              <div className="sys-trend-label" style={{ color: token.colorTextSecondary }}>
                <span>Upload rate</span>
                <span>{latest && latest.uploadRate !== null ? rate(latest.uploadRate) : "–"}</span>
              </div>
              <Sparkline
                series={[{ name: "Upload", values: samples.map((s) => s.uploadRate) }]}
                height={40}
                ariaLabel="Upload rate trend"
                emptyText={counterEmptyText}
                times={times}
                formatValue={rate}
                spanLabel="last 5 min"
              />
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} xl={6} className="sys-col-stretch">
          <Card
            size="small"
            title="Archive"
            style={{ height: "100%" }}
            styles={{ body: { display: "flex", flexDirection: "column", gap: 10 } }}
            extra={
              <Space size={4}>
                <Tag color={arc.supported ? "success" : "default"}>{arc.supported ? "supported" : "off"}</Tag>
                {arc.supported && <Tag color={arc.ready ? "success" : "warning"}>{arc.ready ? "ready" : "not ready"}</Tag>}
              </Space>
            }
          >
            <div>
              <Typography.Text type="secondary" className="sys-label">
                Stored
              </Typography.Text>
              <div className="sys-big">
                {arc.supported ? size(arc.bytes) : "Not supported"}
                {arc.supported && <small>· {count(arc.recordings, "recording")}</small>}
              </div>
            </div>
            {arc.quota_total ? (
              <div>
                <Progress
                  percent={Number(quotaPercent.toFixed(1))}
                  status={quotaPercent > 90 ? "exception" : "normal"}
                  strokeColor={quotaPercent > 90 ? token.colorError : undefined}
                  aria-label="Archive quota used"
                />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {size(arc.quota_used ?? 0)} of {size(arc.quota_total)} quota used
                </Typography.Text>
              </div>
            ) : (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {arc.supported ? "No quota reported by this storage." : "Recording listing is not supported by this storage."}
              </Typography.Text>
            )}
            <Facts
              items={[
                { label: "Recordings", value: arc.recordings },
                { label: "Bytes", value: size(arc.bytes) },
                { label: "Oldest recording", value: archivedOldest ? formatWhen(archivedOldest) : "–", wide: true },
                { label: "Latest upload", value: formatWhen(lastUpload), wide: true },
              ]}
            />
            {arc.last_error && <Alert type="warning" showIcon message="The archive reports an error" description={arc.last_error} />}
          </Card>
        </Col>

        <Col xs={24} sm={12} xl={6} className="sys-col-stretch">
          <Card
            size="small"
            title="Buffer"
            style={{ height: "100%" }}
            styles={{ body: { display: "flex", flexDirection: "column", gap: 10 } }}
            extra={<Tag>{count(segments, "segment")}</Tag>}
          >
            <div>
              <Typography.Text type="secondary" className="sys-label">
                Video in memory
              </Typography.Text>
              <div className="sys-big">
                {size(status.buffer.used)} <small>in the buffer</small>
              </div>
            </div>
            <Facts
              items={[
                { label: "Segments", value: count(segments, "segment"), wide: true },
                { label: "Waiting to upload", value: `${size(pendingBytes)} · ${count(pendingSegments, "segment")}`, wide: true },
                { label: "From hot window", value: count(status.buffer.evicted_from_hot_window, "segment"), wide: true },
                { label: "Before upload", value: count(status.buffer.evicted_before_upload, "segment"), wide: true },
              ]}
            />
            <div className="sys-trend">
              <div className="sys-trend-label" style={{ color: token.colorTextSecondary }}>
                <span>Buffer use</span>
                <span>{latest ? size(latest.bufferUsed) : "–"}</span>
              </div>
              <Sparkline
                series={[{ name: "Buffer", values: samples.map((s) => s.bufferUsed), color: token.colorWarning }]}
                height={40}
                ariaLabel="Buffer usage trend"
                emptyText="Waiting for samples"
                times={times}
                formatValue={size}
                spanLabel="last 5 min"
              />
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="Resource history"
        extra={
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {samples.length ? `${count(samples.length, "sample")} · polled while live` : "waiting for samples"}
          </Typography.Text>
        }
      >
        <div className="sys-charts">
          <ChartTile
            label="Memory used"
            value={`${(latest?.memPercent ?? memPercent).toFixed(1)}%`}
            sub={`of ${size(mem.budget)} budget`}
            series={[{ name: "Memory %", values: samples.map((s) => s.memPercent) }]}
            emptyText="Waiting for samples"
            times={times}
            formatValue={(n) => `${n.toFixed(1)}%`}
          />
          <ChartTile
            label="CPU"
            value={cpu.value}
            sub={`${cpu.sub}${!overviewGone && selfLoad?.cores ? ` · ${selfLoad.cores} cores` : ""}`}
            series={[
              { name: "Aerie", values: samples.map((s) => s.own) },
              { name: "Machine", values: samples.map((s) => s.cpu), color: token.colorInfo },
            ]}
            emptyText={counterEmptyText}
            times={times}
            formatValue={(n) => `${n.toFixed(1)}%`}
          />
          <ChartTile
            label="Upload rate"
            value={rangeLine(latest?.uploadRate, known(selfLoad?.upload) ? selfLoad!.upload! : null, rate)}
            sub="to storage, average over 30 s"
            series={[{ name: "Upload", values: samples.map((s) => s.uploadRate) }]}
            emptyText={counterEmptyText}
            times={times}
            formatValue={rate}
          />
          <ChartTile
            label="Camera FPS"
            value={currentFps !== null && currentFps !== undefined ? `${currentFps.toFixed(1)} fps` : "–"}
            sub={status.cameras.length ? `${count(status.cameras.length, "camera")} in the pool` : "no cameras in the pool"}
            series={[{ name: "FPS", values: samples.map((s) => s.fps), color: token.colorSuccess }]}
            emptyText={cameraEmptyText}
            times={times}
            formatValue={(n) => `${n.toFixed(1)} fps`}
          />
          <ChartTile
            label="Network"
            value={netKnown ? `↓ ${netIn !== null ? rate(netIn) : "–"} ↑ ${netOut !== null ? rate(netOut) : "–"}` : "–"}
            sub={
              netKnown
                ? netWhole
                  ? "whole machine, in / out"
                  : "Aerie traffic (camera + upload rates)"
                : counterSub
            }
            series={[
              { name: "In", values: samples.map((s) => s.netIn), color: token.colorInfo },
              { name: "Out", values: samples.map((s) => s.netOut), color: token.colorWarning },
            ]}
            emptyText={counterEmptyText}
            times={times}
            formatValue={rate}
          />
          <ChartTile
            label="Disk I/O"
            value={diskKnown ? `R ${diskRead !== null ? rate(diskRead) : "–"} · W ${diskWrite !== null ? rate(diskWrite) : "–"}` : "–"}
            sub={diskKnown ? "whole machine, read / write" : counterSub}
            series={[
              { name: "Read", values: samples.map((s) => s.diskRead), color: token.colorWarning },
              { name: "Write", values: samples.map((s) => s.diskWrite), color: token.colorInfo },
            ]}
            emptyText={counterEmptyText}
            times={times}
            formatValue={rate}
          />
          <ChartTile
            label="Buffer memory"
            value={size(latest?.bufferUsed ?? status.buffer.used)}
            sub={`${count(segments, "segment")} held in memory`}
            series={[{ name: "Buffer", values: samples.map((s) => s.bufferUsed), color: token.colorWarning }]}
            emptyText="Waiting for samples"
            times={times}
            formatValue={size}
          />
          <ChartTile
            label="Pending upload"
            value={size(latest?.pendingBytes ?? pendingBytes)}
            sub={`${count(pendingSegments, "segment")} waiting to upload`}
            series={[{ name: "Pending", values: samples.map((s) => s.pendingBytes), color: token.colorInfo }]}
            emptyText="Waiting for samples"
            times={times}
            formatValue={size}
          />
        </div>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12} className="sys-col-stretch">
          <Card
            size="small"
            title="This node"
            style={{ height: "100%" }}
            extra={
              <Space size={4} wrap>
                {meshOn ? <Tag color="processing">in mesh</Tag> : <Tag>standalone</Tag>}
                {meshOn && self?.leader && <Tag color="gold">leader</Tag>}
                {meshOn && selfDraining && <Tag color="warning">draining</Tag>}
              </Space>
            }
          >
            {overview ? (
              <Facts items={nodeFacts} />
            ) : overviewError ? (
              <Typography.Text type="secondary">The node overview is unavailable: {overviewError}</Typography.Text>
            ) : (
              <Typography.Text type="secondary">Waiting for the node overview…</Typography.Text>
            )}
          </Card>
        </Col>
        <Col xs={24} xl={12} className="sys-col-stretch">
          <Card
            size="small"
            title="Pipeline"
            style={{ height: "100%" }}
            extra={
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {details.stats?.service?.version ? `API ${details.stats.service.version}` : ""}
              </Typography.Text>
            }
          >
            <Space direction="vertical" size={12} style={{ width: "100%" }}>
              <Facts
                items={[
                  { label: "Recording here", value: `${streamingHere} of ${status.cameras.length} cameras` },
                  { label: "In memory", value: `${size(status.buffer.used)} · ${count(segments, "segment")}` },
                  { label: "Waiting to upload", value: `${size(pendingBytes)} · ${count(pendingSegments, "segment")}` },
                  { label: "Upload queue", value: `${up.queued} queued · ${up.in_flight} in flight` },
                  { label: "Archived", value: `${count(arc.recordings, "recording")} · ${size(arc.bytes)}` },
                  { label: "Recording days", value: count(details.recordingDays.length, "day") },
                ]}
              />
              <div>
                <div className="sys-trend-label" style={{ color: token.colorTextSecondary }}>
                  <span>Frames per second from server history</span>
                  <span>
                    {fpsHistory.camera.length ? `${fpsHistory.camera[fpsHistory.camera.length - 1].toFixed(1)} fps` : "–"}
                  </span>
                </div>
                {details.statsApiAvailable === false ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {STATS_API_OFF}
                  </Typography.Text>
                ) : details.historyError && details.history.length === 0 ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    Server stats history is unavailable: {details.historyError}
                  </Typography.Text>
                ) : details.history.length === 0 ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    No server history samples yet. The node records one about every 15 seconds while the extended stats API is on.
                  </Typography.Text>
                ) : (
                  <Sparkline
                    series={[
                      { name: "Camera fps", values: fpsHistory.camera, color: token.colorSuccess },
                      { name: "Motion fps", values: fpsHistory.detect, color: token.colorInfo },
                    ]}
                    height={52}
                    ariaLabel="Server stats history: camera and motion frames per second"
                    times={historyTimes(details.history)}
                    formatValue={(n) => `${n.toFixed(1)} fps`}
                  />
                )}
              </div>
            </Space>
          </Card>
        </Col>
      </Row>

      <div id="system-cameras" className="sys-section">
        <CamerasPanel
          cameras={status.cameras}
          overview={overview}
          archive={arc.cameras}
          storage={details.storageByCamera}
          quotaTotal={arc.quota_total}
          history={details.history}
          historyNote={cameraHistoryNote}
          expanded={camera}
          onToggle={toggleCamera}
        />
      </div>

      {status.mesh && (
        <div id="system-mesh" className="sys-section">
          <MeshPanel mesh={status.mesh} overview={overview} />
        </div>
      )}

      <div id="system-storage" className="sys-section">
        <StoragePanel status={status} overview={overview} details={details} />
      </div>

      <div id="system-logs" className="sys-section">
        <LogsPanel overview={overview} overviewError={overviewError} details={details} />
      </div>
    </div>
  );
}

// Inside the app's HashRouter, follow the router's location so a Link to
// /system (for example re-clicking the active rail item) resets the view the
// same way Back/Forward and a reload do. Direct renders without a router fall
// back to raw hash events.
function RoutedSystem() {
  return <SystemPage locationKey={useRouteLocationKey()} />;
}

export default function System() {
  return useInRouterContext() ? <RoutedSystem /> : <SystemPage />;
}
