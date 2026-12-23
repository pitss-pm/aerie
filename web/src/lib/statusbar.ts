// Formatting and content for the bottom status bar: strings, thresholds and
// titles for the live node overview.
import { HOT, knownTemp, lowBattery } from "../pages/mesh/format";
import type { NodeLoad, Overview, OverviewNode, OverviewStorage } from "../hooks/useSystemOverview";

export type BarIconName = "storage" | "cpu" | "disk" | "net" | "mesh" | "battery" | "temp" | "ip" | "clients" | "wifi";
export type BarItemId = "storage" | "mem" | "space" | "total" | "cpu" | "net" | "disk" | "mesh" | "temp" | "battery" | "ip" | "clients" | "wifi";

export type BarItem = {
  id: BarItemId;
  icon: BarIconName;
  to: string;
  text: string;
  title: string;
  bad: boolean;
  // action opens something instead of following the link.
  action?: "wifi";
};

// The bar links to the app's own routes.
export const STORAGE_TO = "/settings?tab=storage";
export const MEMORY_TO = "/settings?tab=memory";
export const MESH_TO = "/mesh";

const finite = (b: number | undefined | null) => (typeof b === "number" && Number.isFinite(b) ? b : 0);

// barSize mirrors menu.js size(): 1-decimal TB, whole GB, rounded MB (no KB).
export function barSize(b: number): string {
  const n = finite(b);
  if (n >= 1e12) return (n / 1e12).toFixed(1) + " TB";
  if (n >= 1e9) return (n / 1e9).toFixed(0) + " GB";
  return Math.round(n / 1e6) + " MB";
}

// barRate mirrors menu.js rate(): 1-decimal MB/s, whole KB/s.
export function barRate(b: number): string {
  const n = finite(b);
  return n >= 1e6 ? (n / 1e6).toFixed(1) + " MB/s" : Math.round(n / 1e3) + " KB/s";
}

// barPair mirrors menu.js pair(): both sides switch to MB/s together when the
// larger one is at least 100 KB/s.
export function barPair(a: number, b: number): [string, string, string] {
  const x = finite(a);
  const y = finite(b);
  const m = Math.max(x, y) >= 1e5;
  const f = (v: number) => (v / (m ? 1e6 : 1e3)).toFixed(m ? 1 : 0);
  return [f(x), f(y), m ? "MB/s" : "KB/s"];
}

export function statusbarModel(o: Overview, tight: boolean): BarItem[] {
  const items: BarItem[] = [];
  const nodes: OverviewNode[] = Array.isArray(o?.nodes) ? o.nodes : [];
  const me: Partial<OverviewNode> = nodes.find((n) => n.self) || {};
  const l: NodeLoad = me.load || {};
  const s: Partial<OverviewStorage> = o?.storage || {};

  if (s.name || s.error) {
    const name = s.name || "Storage";
    const share = s.total
      ? ` ${barSize(finite(s.used))} of ${barSize(s.total)}`
      : s.bytes
        ? " " + barSize(s.bytes)
        : "";
    const text = s.error
      ? `${name}: uploads failing`
      : tight
        ? `${name}${s.total ? ` ${((finite(s.used) / s.total) * 100).toFixed(0)}%` : share}`
        : `${name}${share} ↑ ${barRate(finite(l.upload))}`;
    const title =
      s.error ||
      `Recordings go to ${name}${s.detail ? " (" + s.detail + ")" : ""}. ${Math.round(finite(s.recordings)).toLocaleString("en-US")} recordings, ${finite(s.queued)} waiting to be sent`;
    items.push({ id: "storage", icon: "storage", to: STORAGE_TO, text, title, bad: !!s.error });
  }

  if (me.mem_budget) {
    items.push({
      id: "mem",
      icon: "cpu",
      to: MEMORY_TO,
      text: `${tight ? "" : "Mem "}${barSize(finite(l.mem_used))}/${barSize(me.mem_budget)}`,
      title: `Video held in memory: ${barSize(finite(l.mem_used))} of ${barSize(me.mem_budget)}${l.pressure ? ". The system is short of memory" : ""}`,
      bad: !!l.pressure,
    });
  }

  if (l.disk_total) {
    items.push({
      id: "space",
      icon: "disk",
      to: MESH_TO,
      text: `${tight ? "" : "Disk "}${barSize(finite(l.disk_free))} free`,
      title: `System disk: ${barSize(finite(l.disk_free))} free of ${barSize(l.disk_total)}`,
      bad: typeof l.disk_free === "number" && l.disk_free < l.disk_total * 0.05,
    });
  }

  items.push({
    id: "total",
    icon: "net",
    to: MESH_TO,
    text: `${tight ? "Σ" : "Total "}↓${barSize(finite(l.received))} ↑${barSize(finite(l.sent))}`,
    title: `Since Aerie started: ${barSize(finite(l.received))} received from cameras, ${barSize(finite(l.sent))} sent to storage`,
    bad: false,
  });

  const machineCpu = typeof l.cpu === "number" && l.cpu >= 0;
  const cpu = machineCpu ? l.cpu! : typeof l.own === "number" ? l.own : -1;
  if (cpu >= 0) {
    items.push({
      id: "cpu",
      icon: "cpu",
      to: MESH_TO,
      text: `${tight ? "" : "CPU "}${cpu.toFixed(0)}%`,
      title: machineCpu
        ? `The whole machine uses ${l.cpu!.toFixed(0)}% of its processor, Aerie ${Math.max(l.own ?? 0, 0).toFixed(1)}%`
        : "Processor use by Aerie",
      bad: false,
    });
  }

  if (knownTemp(l.temp)) {
    const t = `${Math.round(l.temp)} °C`;
    items.push({
      id: "temp",
      icon: "temp",
      to: MESH_TO,
      text: tight ? t : `Temp ${t}`,
      title: `Temperature of this device: ${t}${l.temp >= HOT ? ", hot" : ""}`,
      bad: l.temp >= HOT,
    });
  }

  if (me.battery) {
    const { level, charging } = me.battery;
    items.push({
      id: "battery",
      icon: "battery",
      to: MESH_TO,
      text: `${tight ? "" : "Battery "}${level}%${charging ? " ⚡" : ""}`,
      title: `Battery of this device: ${level}%${charging ? ", charging" : lowBattery(me.battery) ? ", low" : ""}`,
      bad: lowBattery(me.battery),
    });
  }

  const machineNet = typeof l.net_in === "number" && l.net_in >= 0;
  const cams = Object.values(l.cameras || {}).reduce((a, b) => a + finite(b), 0);
  const [down, up, unit] = barPair(machineNet ? l.net_in! : cams, machineNet ? finite(l.net_out) : finite(l.upload));
  items.push({
    id: "net",
    icon: "net",
    to: MESH_TO,
    text: tight ? `↓${down} ↑${up} ${unit}` : `Net ↓ ${down} ↑ ${up} ${unit}`,
    title: machineNet ? "Network traffic of the whole machine" : "Network traffic of Aerie",
    bad: false,
  });

  if (typeof l.disk_read === "number" && l.disk_read >= 0) {
    const [r, w, du] = barPair(Math.max(l.disk_read, 0), Math.max(finite(l.disk_write), 0));
    items.push({
      id: "disk",
      icon: "disk",
      to: MESH_TO,
      text: tight ? `R${r} W${w} ${du}` : `Disk read ${r} write ${w} ${du}`,
      title: "Disk traffic of the whole machine: read and written",
      bad: false,
    });
  }

  const net = o?.network;
  if (net?.addresses?.length) {
    const ip = net.addresses[0].ip;
    items.push({
      id: "ip",
      icon: "ip",
      to: MESH_TO,
      text: tight ? ip : `IP ${ip}`,
      title: `Addresses of this device: ${net.addresses.map((a) => `${a.ip} (${a.interface})`).join(", ")}`,
      bad: false,
    });
  }
  if (net?.wifi) {
    items.push({ id: "wifi", icon: "wifi", to: MESH_TO, action: "wifi", text: "Wi-Fi", title: "Choose the Wi-Fi network", bad: false });
  }
  if (net) {
    const c = finite(net.clients);
    items.push({
      id: "clients",
      icon: "clients",
      to: MESH_TO,
      text: tight ? String(c) : `${c} ${c === 1 ? "client" : "clients"}`,
      title: "Devices that are using Aerie now",
      bad: false,
    });
  }

  if (o?.mesh) {
    const n = nodes.length;
    items.push({
      id: "mesh",
      icon: "mesh",
      to: MESH_TO,
      text: tight ? String(n) : `${n} ${n === 1 ? "node" : "nodes"}`,
      title: "Devices in the mesh",
      bad: false,
    });
  }

  return items;
}

// statusbarHealthy is the right-hand indicator: green when the node answers,
// /api/health is ok (when it answers) and nothing critical is flagged.
export function statusbarHealthy(
  o: Overview | null | undefined,
  healthStatus: string | null | undefined,
): boolean {
  if (!o) return false;
  if (healthStatus && healthStatus !== "ok") return false;
  if (o.storage?.error) return false;
  const me = (Array.isArray(o.nodes) ? o.nodes : []).find((n) => n.self);
  if (me?.load?.pressure) return false;
  return true;
}
