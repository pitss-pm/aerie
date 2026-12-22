import { describe, expect, it } from "vitest";
import type { Overview } from "../hooks/useSystemOverview";
import { barPair, barRate, barSize, statusbarHealthy, statusbarModel } from "./statusbar";
import { makeBarOverview } from "../test/statusbar";

describe("status bar formatting", () => {
  it("formats sizes like menu.js: 1-dec TB, whole GB, rounded MB (no KB)", () => {
    expect(barSize(0)).toBe("0 MB");
    expect(barSize(999_499)).toBe("1 MB");
    expect(barSize(747e6)).toBe("747 MB");
    expect(barSize(999_499_999)).toBe("999 MB");
    expect(barSize(1e9)).toBe("1 GB");
    expect(barSize(110e9)).toBe("110 GB");
    expect(barSize(5.5e12)).toBe("5.5 TB");
    expect(barSize(1.25e12)).toBe("1.3 TB");
    expect(barSize(Number.NaN)).toBe("0 MB");
  });

  it("formats rates like menu.js: 1-dec MB/s, whole KB/s", () => {
    expect(barRate(0)).toBe("0 KB/s");
    expect(barRate(573_625)).toBe("574 KB/s");
    expect(barRate(999_499)).toBe("999 KB/s");
    expect(barRate(1e6)).toBe("1.0 MB/s");
    expect(barRate(10_300_000)).toBe("10.3 MB/s");
  });

  it("formats pairs with a shared threshold at 100 KB/s", () => {
    expect(barPair(0, 31_000)).toEqual(["0", "31", "KB/s"]);
    expect(barPair(99_999, 0)).toEqual(["100", "0", "KB/s"]);
    expect(barPair(100_000, 0)).toEqual(["0.1", "0.0", "MB/s"]);
    expect(barPair(600_000, 10_300_000)).toEqual(["0.6", "10.3", "MB/s"]);
    // Both sides switch unit together when either is at least 100 KB/s.
    expect(barPair(5_000, 200_000)).toEqual(["0.0", "0.2", "MB/s"]);
  });
});

describe("statusbarModel", () => {
  it("renders the eight live items in order with exact desktop text and titles", () => {
    const items = statusbarModel(makeBarOverview(), false);
    expect(items.map((i) => i.id)).toEqual(["storage", "mem", "space", "total", "cpu", "net", "disk", "mesh"]);
    expect(items.map((i) => i.text)).toEqual([
      "Google Drive 110 GB of 5.5 TB ↑ 0 KB/s",
      "Mem 747 MB/5 GB",
      "Disk 6 GB free",
      "Total ↓418 MB ↑326 MB",
      "CPU 18%",
      "Net ↓ 0.6 ↑ 10.3 MB/s",
      "Disk read 0 write 31 KB/s",
      "1 node",
    ]);
    expect(items.map((i) => i.title)).toEqual([
      "Recordings go to Google Drive. 748 recordings, 1 waiting to be sent",
      "Video held in memory: 747 MB of 5 GB",
      "System disk: 6 GB free of 200 GB",
      "Since Aerie started: 418 MB received from cameras, 326 MB sent to storage",
      "The whole machine uses 18% of its processor, Aerie 16.2%",
      "Network traffic of the whole machine",
      "Disk traffic of the whole machine: read and written",
      "Devices in the mesh",
    ]);
    expect(items.map((i) => i.to)).toEqual([
      "/settings?tab=storage",
      "/settings?tab=memory",
      "/mesh",
      "/mesh",
      "/mesh",
      "/mesh",
      "/mesh",
      "/mesh",
    ]);
    // 6 GB of 200 GB is under 5%, so the disk item is red like the live bar.
    expect(items.map((i) => i.bad)).toEqual([false, false, true, false, false, false, false, false]);
  });

  it("renders compact labels under 640px", () => {
    const items = statusbarModel(makeBarOverview(), true);
    expect(items.map((i) => i.text)).toEqual([
      "Google Drive 2%",
      "747 MB/5 GB",
      "6 GB free",
      "Σ↓418 MB ↑326 MB",
      "18%",
      "↓0.6 ↑10.3 MB/s",
      "R0 W31 KB/s",
      "1",
    ]);
  });

  it("marks a storage error red, replaces the text and uses the error as title", () => {
    const o = makeBarOverview();
    o.storage.error = "token expired";
    const [storage] = statusbarModel(o, false);
    expect(storage.text).toBe("Google Drive: uploads failing");
    expect(storage.title).toBe("token expired");
    expect(storage.bad).toBe(true);
  });

  it("includes storage detail, recordings with separators and queued count in the title", () => {
    const o = makeBarOverview();
    o.storage.detail = "media@example.com";
    o.storage.recordings = 1234;
    o.storage.queued = 3;
    const [storage] = statusbarModel(o, false);
    expect(storage.title).toBe(
      "Recordings go to Google Drive (media@example.com). 1,234 recordings, 3 waiting to be sent",
    );
  });

  it("uses bytes when storage has no total", () => {
    const o = makeBarOverview();
    o.storage.total = 0;
    o.storage.used = 0;
    o.storage.bytes = 12e9;
    expect(statusbarModel(o, false)[0].text).toBe("Google Drive 12 GB ↑ 0 KB/s");
    expect(statusbarModel(o, true)[0].text).toBe("Google Drive 12 GB");
  });

  it("marks memory pressure red and appends the sentence to the title", () => {
    const o = makeBarOverview();
    o.nodes[0].load!.pressure = true;
    const mem = statusbarModel(o, false).find((i) => i.id === "mem")!;
    expect(mem.bad).toBe(true);
    expect(mem.title).toBe("Video held in memory: 747 MB of 5 GB. The system is short of memory");
  });

  it("uses the strict 5% disk threshold", () => {
    const at = makeBarOverview();
    at.nodes[0].load!.disk_total = 200e9;
    at.nodes[0].load!.disk_free = 10e9; // exactly 5%
    expect(statusbarModel(at, false).find((i) => i.id === "space")!.bad).toBe(false);
    const below = makeBarOverview();
    below.nodes[0].load!.disk_total = 200e9;
    below.nodes[0].load!.disk_free = 9.9e9; // 4.95%
    expect(statusbarModel(below, false).find((i) => i.id === "space")!.bad).toBe(true);
  });

  it("hides items whose fields are absent", () => {
    const o = makeBarOverview();
    o.mesh = false;
    o.nodes[0].mem_budget = 0;
    delete o.nodes[0].load!.disk_total;
    o.nodes[0].load!.cpu = -1;
    delete o.nodes[0].load!.own;
    o.nodes[0].load!.disk_read = -1;
    const ids = statusbarModel(o, false).map((i) => i.id);
    expect(ids).toEqual(["storage", "total", "net"]);
  });

  it("falls back to Aerie's own CPU and network when the machine figures are unknown", () => {
    const o = makeBarOverview();
    const load = o.nodes[0].load!;
    load.cpu = -1;
    load.own = 16.24;
    load.net_in = -1;
    load.net_out = -1;
    load.upload = 250_000;
    load.cameras = { a: 150_000, b: 50_000 };
    const items = statusbarModel(o, false);
    const cpu = items.find((i) => i.id === "cpu")!;
    expect(cpu.text).toBe("CPU 16%");
    expect(cpu.title).toBe("Processor use by Aerie");
    const net = items.find((i) => i.id === "net")!;
    expect(net.text).toBe("Net ↓ 0.2 ↑ 0.3 MB/s");
    expect(net.title).toBe("Network traffic of Aerie");
  });

  it("shows the device temperature and battery between CPU and network", () => {
    const o = makeBarOverview();
    o.nodes[0].load!.temp = 72.6;
    o.nodes[0].battery = { level: 80, charging: false };
    const items = statusbarModel(o, false);
    expect(items.map((i) => i.id)).toEqual([
      "storage",
      "mem",
      "space",
      "total",
      "cpu",
      "temp",
      "battery",
      "net",
      "disk",
      "mesh",
    ]);
    const temp = items.find((i) => i.id === "temp")!;
    expect(temp.icon).toBe("temp");
    expect(temp.to).toBe("/mesh");
    expect(temp.text).toBe("Temp 73 °C");
    expect(temp.title).toBe("Temperature of this device: 73 °C");
    expect(temp.bad).toBe(false);
    const battery = items.find((i) => i.id === "battery")!;
    expect(battery.icon).toBe("battery");
    expect(battery.to).toBe("/mesh");
    expect(battery.text).toBe("Battery 80%");
    expect(battery.title).toBe("Battery of this device: 80%");
    expect(battery.bad).toBe(false);
  });

  it("marks a hot device and a low battery red, and shows charging", () => {
    const o = makeBarOverview();
    o.nodes[0].load!.temp = 90;
    o.nodes[0].battery = { level: 10, charging: false };
    let items = statusbarModel(o, false);
    const temp = items.find((i) => i.id === "temp")!;
    expect(temp.bad).toBe(true);
    expect(temp.title).toBe("Temperature of this device: 90 °C, hot");
    const battery = items.find((i) => i.id === "battery")!;
    expect(battery.bad).toBe(true);
    expect(battery.title).toBe("Battery of this device: 10%, low");

    o.nodes[0].battery = { level: 10, charging: true };
    items = statusbarModel(o, false);
    const charging = items.find((i) => i.id === "battery")!;
    expect(charging.text).toBe("Battery 10% ⚡");
    expect(charging.title).toBe("Battery of this device: 10%, charging");
    expect(charging.bad).toBe(false);

    // 15% is the last low level, 16% is not low.
    o.nodes[0].battery = { level: 15, charging: false };
    expect(statusbarModel(o, false).find((i) => i.id === "battery")!.bad).toBe(true);
    o.nodes[0].battery = { level: 16, charging: false };
    expect(statusbarModel(o, false).find((i) => i.id === "battery")!.bad).toBe(false);
  });

  it("uses compact temperature and battery text", () => {
    const o = makeBarOverview();
    o.nodes[0].load!.temp = 72.6;
    o.nodes[0].battery = { level: 80, charging: false };
    const items = statusbarModel(o, true);
    expect(items.find((i) => i.id === "temp")!.text).toBe("73 °C");
    expect(items.find((i) => i.id === "battery")!.text).toBe("80%");
  });

  it("hides an unknown temperature and a node without a battery", () => {
    const o = makeBarOverview();
    o.nodes[0].load!.temp = -1;
    expect(statusbarModel(o, false).map((i) => i.id)).not.toContain("temp");
    o.nodes[0].load!.temp = 0;
    expect(statusbarModel(o, false).map((i) => i.id)).not.toContain("temp");
    expect(statusbarModel(o, false).map((i) => i.id)).not.toContain("battery");
  });

  it("handles one node, several nodes, and no nodes without crashing", () => {
    const one = makeBarOverview();
    expect(statusbarModel(one, false).find((i) => i.id === "mesh")!.text).toBe("1 node");
    expect(statusbarModel(one, true).find((i) => i.id === "mesh")!.text).toBe("1");

    const many = makeBarOverview();
    many.nodes.push({ ...many.nodes[0], id: "phone", self: false });
    expect(statusbarModel(many, false).find((i) => i.id === "mesh")!.text).toBe("2 nodes");

    const none = makeBarOverview();
    none.nodes = [];
    const items = statusbarModel(none, false);
    expect(items.map((i) => i.id)).toEqual(["storage", "total", "net", "mesh"]);
    expect(items.find((i) => i.id === "mesh")!.text).toBe("0 nodes");
  });

  it("does not crash when storage or load is missing", () => {
    const o = makeBarOverview();
    delete (o as Partial<Overview>).storage;
    o.nodes[0].load = null;
    o.mesh = false;
    const items = statusbarModel(o, false);
    expect(items.map((i) => i.id)).toEqual(["mem", "total", "net"]);
    expect(items[0].text).toBe("Mem 0 MB/5 GB");
    expect(items[1].text).toBe("Total ↓0 MB ↑0 MB");
  });
});

describe("statusbarHealthy", () => {
  it("is healthy when the node answers, health is ok and nothing is critical", () => {
    expect(statusbarHealthy(makeBarOverview(), "ok")).toBe(true);
    // An unknown health answer (e.g. older node) relies on the overview alone.
    expect(statusbarHealthy(makeBarOverview(), null)).toBe(true);
  });

  it("is unhealthy on an overview error, bad health, storage error or memory pressure", () => {
    expect(statusbarHealthy(null, "ok")).toBe(false);
    expect(statusbarHealthy(makeBarOverview(), "error")).toBe(false);
    const storage = makeBarOverview();
    storage.storage.error = "uploads failing";
    expect(statusbarHealthy(storage, "ok")).toBe(false);
    const pressure = makeBarOverview();
    pressure.nodes[0].load!.pressure = true;
    expect(statusbarHealthy(pressure, "ok")).toBe(false);
  });

  it("keeps the healthy label when only the disk is low, like the live bar", () => {
    expect(statusbarHealthy(makeBarOverview(), "ok")).toBe(true);
  });
});
