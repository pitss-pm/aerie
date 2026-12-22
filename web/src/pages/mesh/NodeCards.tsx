// One card per live node: identity, rates, memory, connections, disk and the
// 5-minute processor and network charts accumulated while polling.
import { useId, useState, type PointerEvent, type ReactNode } from "react";
import { Card, Tag, Typography } from "antd";
import { CHART_H, CHART_W, chartWindow, networkTop, nearestSample, seriesPath, type Series } from "./chart";
import { countOf, duration, HOT, knownTemp, lowBattery, platformName, processor, rate, size, sum, traffic } from "./format";
import { nodeConnections, queuedUploadBytes, streamsOn, type Sample, type Tracking } from "./tracking";
import type { Overview, OverviewNode } from "./types";

type SparklineProps = {
  label: string;
  series: Series[];
  points: Sample[];
  top: number;
  readout: (p: Sample) => string;
  now: number;
};

export function Sparkline({ label, series, points, top, readout, now }: SparklineProps) {
  // Remember where in the chart the pointer is, not the readout text, so the
  // note always reflects the latest poll's points and time window without
  // waiting for another pointer move.
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);
  const { t0, t1 } = chartWindow(points, now);
  const at = hoverFrac === null ? null : t0 + hoverFrac * (t1 - t0);
  const hovered = at === null || !points.length ? undefined : nearestSample(points, at);
  const note = hovered ? `${new Date(hovered.at).toLocaleTimeString()} · ${readout(hovered)}` : "5 min";
  const multi = series.length > 1;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!points.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    setHoverFrac(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
  };

  return (
    <div className="mesh-chart">
      <p>
        <span className="mesh-chart-keys">
          {series.map((s) => (
            <span key={s.key} className={multi ? "mesh-key" : "mesh-key-text"}>
              {multi && <i style={{ background: s.color }} />}
              {s.name}
            </span>
          ))}
        </span>
        <span className="mesh-chart-note">{note}</span>
      </p>
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
        onPointerMove={onMove}
        onPointerLeave={() => setHoverFrac(null)}
      >
        <path d={`M0 ${CHART_H - 1}H${CHART_W}`} className="mesh-chart-base" />
        {series.map((s) => (
          <path key={s.key} d={seriesPath(points, s.key, t0, top, t1)} stroke={s.color} className="mesh-chart-line" />
        ))}
      </svg>
    </div>
  );
}

function Meter({ percent, low, label }: { percent: number; low?: boolean; label: string }) {
  const pct = Math.max(0, Math.min(100, percent));
  return (
    <span
      className={`mesh-meter${low ? " low" : ""}`}
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

function NodeCard({ node: n, overview, points, now }: { node: OverviewNode; overview: Overview; points: Sample[]; now: number }) {
  const titleId = useId();
  const l = n.load || {};
  const [down, up, whole] = traffic(n);
  const [cpu, all] = processor(n);
  const streams = streamsOn(overview.cameras, n.id);
  const conn = nodeConnections(n, streams.length);
  const memUsed = l.mem_used || 0;
  const memPct = Math.min(100, (memUsed / Math.max(n.mem_budget, 1)) * 100);
  const queued = queuedUploadBytes(n);
  const diskTotal = l.disk_total || 0;
  const diskUsedPct = diskTotal ? Math.min(100, ((diskTotal - (l.disk_free || 0)) / diskTotal) * 100) : 0;

  return (
    <Card
      size="small"
      className="mesh-node-card"
      role="region"
      aria-labelledby={titleId}
      title={
        <div className="mesh-node-head">
          <Typography.Title id={titleId} level={3} className="mesh-node-id">
            {n.id}
          </Typography.Title>
          <span className="mesh-badges">
            {platformName(n.platform) && <Tag>{platformName(n.platform)}</Tag>}
            {n.self && <Tag color="blue">this device</Tag>}
            {overview.mesh && n.leader && <Tag color="gold">leader</Tag>}
            {n.draining && <Tag color="warning">handing over its cameras</Tag>}
            {!n.ffmpeg && (
              <Tag color="error" title="ffmpeg is missing, so motion detection is off">
                no motion detection
              </Tag>
            )}
          </span>
        </div>
      }
    >
      <dl className="mesh-dl">
        {n.battery && (
          <Row
            label="Battery"
            value={
              <>
                {n.battery.level}%{n.battery.charging ? ", charging" : lowBattery(n.battery) ? ", low" : ""}
                <Meter percent={n.battery.level} low={lowBattery(n.battery)} label="Battery level" />
              </>
            }
          />
        )}
        {knownTemp(l.temp) && (
          <Row
            label="Temperature"
            value={l.temp >= HOT ? <span className="mesh-bad">⚠ {Math.round(l.temp)} °C, hot</span> : `${Math.round(l.temp)} °C`}
          />
        )}
        <Row label={whole ? "Download" : "Download (Aerie)"} value={rate(down)} />
        <Row label={whole ? "Upload" : "Upload (Aerie)"} value={rate(up)} />
        <Row label="Streams" value={streams.length ? `${streams.length}, ${rate(sum(l.cameras))}` : "None"} />
        {streams.length > 0 && <dd className="mesh-dl-sub">{streams.map((c) => c.name).join(", ")}</dd>}
        <Row label="Connections" value={String(conn.open)} />
        {conn.detail && <dd className="mesh-dl-sub">{conn.detail}</dd>}
        <Row
          label="Video in memory"
          value={
            <>
              {size(memUsed)} of {size(n.mem_budget)}
              <Meter percent={memPct} low={!!l.pressure} label="Video in memory" />
            </>
          }
        />
        <Row
          label="Memory pressure"
          value={
            l.pressure ? <span className="mesh-bad">⚠ Short of memory</span> : <span className="mesh-ok">✓ None</span>
          }
        />
        <Row
          label="Data since start"
          value={`↓ ${size(l.received || 0)} from cameras, ↑ ${size(l.sent || 0)} to storage`}
        />
        {(queued.bytes > 0 || queued.active > 0) && (
          <Row
            label="Upload queue"
            value={`${size(queued.bytes)} waiting${queued.active ? `, ${countOf(queued.active, "file")} sending` : ""}`}
          />
        )}
        {diskTotal > 0 && (
          <Row
            label="Disk space"
            value={
              <>
                {size(l.disk_free || 0)} free of {size(diskTotal)}
                <Meter percent={diskUsedPct} low={diskUsedPct > 90} label="Disk used" />
              </>
            }
          />
        )}
        {(l.disk_read ?? -1) >= 0 && (
          <Row label="Disk" value={`${rate(l.disk_read || 0)} read, ${rate(l.disk_write || 0)} written`} />
        )}
        <Row label={n.self ? "Running for" : "Seen for"} value={duration(n.up)} />
        {overview.mesh && !n.self && (
          <Row label="Last heard" value={n.seen < 1.5 ? "just now" : duration(n.seen) + " ago"} />
        )}
        {n.addr && <Row label="Address" value={n.addr.replace(/:\d+$/, "")} />}
      </dl>

      {cpu !== null && (
        <Sparkline
          label="Processor use"
          series={[{ key: "cpu", color: "var(--m-in)", name: `${all ? "CPU" : "CPU (Aerie)"} ${cpu.toFixed(0)}%` }]}
          points={points}
          top={100}
          readout={(p) => `${(p.cpu ?? 0).toFixed(0)}%`}
          now={now}
        />
      )}
      <Sparkline
        label="Network"
        series={[
          { key: "in", color: "var(--m-in)", name: `Down ${rate(down)}` },
          { key: "out", color: "var(--m-out)", name: `Up ${rate(up)}` },
        ]}
        points={points}
        top={networkTop(points)}
        readout={(p) => `↓ ${rate(p.in)} ↑ ${rate(p.out)}`}
        now={now}
      />
    </Card>
  );
}

export default function NodeCards({ overview, tracking, now }: { overview: Overview; tracking: Tracking; now: number }) {
  return (
    <div className="mesh-nodes">
      {overview.nodes.map((n) => (
        <NodeCard key={n.id} node={n} overview={overview} points={tracking.history.get(n.id) ?? []} now={now} />
      ))}
    </div>
  );
}
