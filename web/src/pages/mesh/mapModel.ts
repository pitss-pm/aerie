// Lays out the wire map: camera boxes on the left, nodes in the middle,
// storage on the right, and the wires, peer links and labels between them.
// Pure geometry, so it can be tested without a browser layout.
import { countOf, cut, duration, hopText, ms, platformName, processor, rate, size, traffic } from "./format";
import type { LostNode, MeshLink, Overview, OverviewNode } from "./types";

export type WireKind = "in" | "out" | "peer" | "idle" | "weak";

export type MapWire = {
  // id names the wire's endpoints, not its kind or position, so React keeps the
  // same element (and keyboard focus and tooltip) when a wire changes state.
  id: string;
  kind: WireKind;
  d: string;
  strokeWidth: number;
  // Byte rate that drives the moving flow dashes; null for no flow. Peer
  // links use a small positive number for their slow idle flow.
  flow: number | null;
  label: string;
  ids: string[];
};

export type MapCamera = {
  id: string;
  name: string;
  label: string;
  ids: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub: string;
  titleX: number;
  titleY: number;
  subX: number;
  subY: number;
  motion: boolean;
  motionCx: number;
  motionCy: number;
};

export type MapNode = {
  id: string;
  label: string;
  ids: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  state: string;
  more: string;
  titleX: number;
  titleY: number;
  stateX: number;
  stateY: number;
  moreX: number;
  moreY: number;
  self: boolean;
  lost: boolean;
  cpu: number | null;
  cpuWhole: boolean;
  memFrac: number;
  pressure: boolean;
  meterX: number;
  meterW: number;
  cpuY: number;
  memY: number;
  pulseCx: number;
  pulseCy: number;
};

export type MapStorage = {
  label: string;
  ids: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  line1: string;
  line2: string;
  titleX: number;
  titleY: number;
  line1X: number;
  line1Y: number;
  line2X: number;
  line2Y: number;
  meterX: number;
  meterY: number;
  meterW: number;
  share: number;
  hasTotal: boolean;
};

export type MapPeerLabel = {
  id: string;
  x: number;
  y: number;
  text: string;
  label: string;
  ids: string[];
};

export type MapModel = {
  width: number;
  height: number;
  tight: boolean;
  wires: MapWire[];
  cameras: MapCamera[];
  nodes: MapNode[];
  storage: MapStorage;
  peerLabels: MapPeerLabel[];
  peers: boolean;
  liveIds: string[];
};

const thick = (r: number) => (r ? Math.min(6, 2 + Math.sqrt(r / 1e6) * 1.5) : 2);
const curve = (x1: number, y1: number, x2: number, y2: number) =>
  `M${x1} ${y1}C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`;

const isLost = (n: OverviewNode | LostNode): n is LostNode => "lost" in n;

// isFaded says whether an item is dimmed because a live node is focused and
// the item does not belong to that node.
export function isFaded(ids: string[], chosen: string | null, liveIds: ReadonlySet<string>): boolean {
  return !!chosen && liveIds.has(chosen) && !ids.includes(chosen);
}

export function buildMap(o: Overview, lost: LostNode[], width: number, now: number): MapModel {
  const W = Math.max(width, 280);
  const tight = W < 640;
  // Characters per pixel budget for truncated labels: slightly tighter when
  // the smaller mobile font is used, so full names still fit where they can.
  const camTitlePer = tight ? 5.8 : 7.2;
  const camSubPer = tight ? 4.8 : 6;
  const nodeTitlePer = tight ? 6.3 : 8;
  const smallPer = tight ? 5.2 : 6.2;
  const storageTitlePer = tight ? 6.2 : 7.8;
  const nodes: (OverviewNode | LostNode)[] = [...o.nodes, ...lost];
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const cams = o.cameras
    .filter((c) => c.on)
    .sort((a, b) => {
      const ai = order.get(a.active || a.owner || "") ?? 99;
      const bi = order.get(b.active || b.owner || "") ?? 99;
      return ai - bi || a.name.localeCompare(b.name);
    });

  const camW = tight ? W * 0.27 : Math.min(190, W * 0.2);
  const nodeW = tight ? W * 0.32 : Math.min(230, W * 0.26);
  const stoW = tight ? W * 0.24 : Math.min(190, W * 0.2);
  const camH = 42;
  const nodeH = 96;
  const stoH = 92;
  const peers = o.mesh && nodes.length > 1;
  const gap = peers ? 46 : 20;
  const H = Math.max(cams.length * (camH + 10), nodes.length * (nodeH + gap), stoH) + 12;
  const nodeX = (W - nodeW) / 2 - (tight ? 0 : W * 0.02);
  const stoX = W - stoW - 1;
  const camY = (i: number) => H / 2 + (i - (cams.length - 1) / 2) * (camH + 10);
  const nodeY = (i: number) =>
    H / 2 + (i - (nodes.length - 1) / 2) * Math.max(nodeH + gap, Math.min(H / Math.max(nodes.length, 1), 190));

  const wires: MapWire[] = [];
  const pushWire = (
    id: string,
    kind: WireKind,
    d: string,
    strokeWidth: number,
    label: string,
    ids: string[],
    flow: number | null,
  ) => {
    wires.push({ id, kind, d, strokeWidth, flow: flow && flow > 0 ? flow : null, label, ids });
  };

  const cameras: MapCamera[] = [];
  const spread = new Map<string, number>();
  cams.forEach((c, i) => {
    const id = c.active || c.owner || "";
    const n = order.get(id);
    const on = !!c.active;
    const y = camY(i);
    if (n !== undefined) {
      const mates = cams.filter((x) => (x.active || x.owner) === id).length;
      const k = spread.get(id) || 0;
      spread.set(id, k + 1);
      const ty = nodeY(n) + (k - (mates - 1) / 2) * Math.min(10, 64 / mates);
      pushWire(
        `cam-${c.name}`,
        on ? "in" : "idle",
        curve(camW + 1, y, nodeX, ty),
        on ? thick(c.rate) : 1.5,
        `${c.name} → ${id}\n${on ? rate(c.rate) : "not connected" + (c.error ? ": " + c.error : "")}`,
        [id],
        on ? c.rate : null,
      );
    }
    const sub = on ? (tight ? "" : c.motion ? "Motion · " : "") + rate(c.rate) : "Offline";
    cameras.push({
      id: `cam-${c.name}`,
      name: c.name,
      label: `${c.name}\nRecorded by ${id || "nobody"}${c.motion ? "\nMotion now" : ""}`,
      ids: id ? [id] : [],
      x: 1,
      y: y - camH / 2,
      w: camW,
      h: camH,
      title: cut(c.name, camW - 16, camTitlePer),
      sub: cut(sub, camW - 16, camSubPer),
      titleX: 10,
      titleY: y - 3,
      subX: 10,
      subY: y + 13,
      motion: c.motion,
      motionCx: camW - 8,
      motionCy: y - 12,
    });
  });

  const nodesOut: MapNode[] = [];
  nodes.forEach((n, i) => {
    const y = nodeY(i);
    const l = n.load || {};
    const [cpu, whole] = processor(n);
    const lost = isLost(n);
    const streams = cams.filter((c) => c.active === n.id).length;
    if (!lost && o.storage.type !== "discard") {
      const sy = H / 2 + (i - (nodes.length - 1) / 2) * Math.min(16, 70 / Math.max(nodes.length, 1));
      const up = l.upload || 0;
      pushWire(
        `out-${n.id}`,
        o.storage.error && n.self ? "weak" : up ? "out" : "idle",
        curve(nodeX + nodeW, y, stoX, sy),
        thick(up),
        `${n.id} → ${o.storage.name}\n${rate(up)}`,
        [n.id],
        up > 0 ? up : null,
      );
    }
    const state = lost
      ? `Lost ${duration(Math.max(0, now - n.lost) / 1000)} ago`
      : countOf(streams, "stream") + (cpu === null ? "" : ` · ${whole ? "" : "Aerie "}CPU ${cpu.toFixed(0)}%`);
    const more = lost
      ? ""
      : n.battery
        ? `${n.battery.charging ? "⚡ Charging" : "Battery"} ${n.battery.level}%`
        : `↓ ${rate(traffic(n)[0])} ↑ ${rate(traffic(n)[1])}`;
    const label = `${l.pressure ? "⚠ Memory pressure\n" : ""}Memory ${size(l.mem_used || 0)} of ${size(n.mem_budget)}\n${n.id}${n.self ? " (this one)" : ""}\n${platformName(n.platform)}\n${state}\n${more}`;
    nodesOut.push({
      id: n.id,
      label,
      ids: [n.id],
      x: nodeX,
      y: y - nodeH / 2,
      w: nodeW,
      h: nodeH,
      title: cut(n.id, nodeW - 22, nodeTitlePer),
      state: cut(state, nodeW - 18, smallPer),
      more: cut(more, nodeW - 18, smallPer),
      titleX: nodeX + 12,
      titleY: y - 18,
      stateX: nodeX + 12,
      stateY: y + 1,
      moreX: nodeX + 12,
      moreY: y + 17,
      self: !!n.self,
      lost,
      cpu: lost ? null : cpu,
      cpuWhole: whole,
      memFrac: Math.min(1, (l.mem_used || 0) / Math.max(n.mem_budget, 1)),
      pressure: !lost && !!l.pressure,
      meterX: nodeX + 12,
      meterW: nodeW - 24,
      cpuY: y + 27,
      memY: y + 37,
      pulseCx: nodeX + nodeW - 12,
      pulseCy: y - 22,
    });
  });

  // Mesh peer links: one wire for every pair of live nodes that hear each
  // other, from either side's measurement.
  const peerLabels: MapPeerLabel[] = [];
  if (o.mesh) for (let i = 0; i < o.nodes.length; i++) {
    const n = o.nodes[i];
    for (let j = i + 1; j < o.nodes.length; j++) {
      const m = o.nodes[j];
      const known = [(n.links || {})[m.id], (m.links || {})[n.id]].filter((x): x is MeshLink => !!x);
      if (!known.length) continue;
      const rtt = Math.max(...known.map((x) => x.rtt));
      const hops = Math.max(...known.map((x) => x.hops ?? -1));
      const loss = Math.max(...known.map((x) => x.loss));
      const weak = loss > 0.1 || rtt > 250;
      const y1 = nodeY(i) + nodeH / 2;
      const y2 = nodeY(j) - nodeH / 2;
      const near = j === i + 1;
      const x = nodeX + nodeW / 2;
      const side = nodeX + nodeW + 14 * (j - i);
      const d = near
        ? `M${x} ${y1}L${x} ${y2}`
        : `M${nodeX + nodeW} ${nodeY(i) + 24}C${side + 14} ${nodeY(i) + 24} ${side + 14} ${nodeY(j) - 24} ${nodeX + nodeW} ${nodeY(j) - 24}`;
      const label = `${n.id} ↔ ${m.id}\nLatency ${ms(rtt)}\n${hopText(hops)}\n${(loss * 100).toFixed(0)}% of heartbeats lost`;
      pushWire(`peer-${n.id}-${m.id}`, weak ? "weak" : "peer", d, 2.5, label, [n.id, m.id], 1);
      if (near) {
        const text = ms(rtt) + (hops >= 0 ? " · " + hopText(hops) : "") + (weak ? " · weak" : "");
        peerLabels.push({ id: `peer-label-${n.id}-${m.id}`, x: x + 10, y: (y1 + y2) / 2 + 4, text, label, ids: [n.id, m.id] });
      }
    }
  }

  const s = o.storage;
  const share = s.total ? s.used / s.total : 0;
  const line1 = s.error ? "Uploads failing" : s.type === "discard" ? "Nothing is kept" : size(s.bytes) + (tight ? "" : " of video");
  const line2 = s.total ? size(s.total - s.used) + " free" : countOf(s.recordings, "file");
  const storage: MapStorage = {
    label: `${s.name}${s.detail ? " · " + s.detail : ""}\n${countOf(s.recordings, "recording")}, ${size(s.bytes)}${s.total ? `\n${size(s.used)} of ${size(s.total)} used` : ""}${s.error ? "\n" + s.error : ""}`,
    ids: o.nodes.map((n) => n.id),
    x: stoX,
    y: H / 2 - stoH / 2,
    w: stoW,
    h: stoH,
    title: cut(s.name, stoW - 16, storageTitlePer),
    line1: cut(line1, stoW - 14, smallPer),
    line2: cut(line2, stoW - 14, smallPer),
    titleX: stoX + 10,
    titleY: H / 2 - 22,
    line1X: stoX + 10,
    line1Y: H / 2 - 3,
    line2X: stoX + 10,
    line2Y: H / 2 + 14,
    meterX: stoX + 10,
    meterY: H / 2 + 26,
    meterW: stoW - 20,
    share,
    hasTotal: s.total > 0,
  };

  return {
    width: W,
    height: H,
    tight,
    wires,
    cameras,
    nodes: nodesOut,
    storage,
    peerLabels,
    peers,
    liveIds: o.nodes.map((n) => n.id),
  };
}
