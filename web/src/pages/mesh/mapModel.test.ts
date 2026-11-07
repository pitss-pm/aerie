import { describe, expect, it } from "vitest";
import { makeOverview, NOW, labNode } from "./fixtures";
import { buildMap, isFaded } from "./mapModel";
import type { LostNode, Overview } from "./types";

const map = () => buildMap(makeOverview(), [], 1000, NOW);

describe("buildMap geometry", () => {
  it("lays out three columns and sizes the canvas for the content", () => {
    const m = map();
    expect(m.width).toBe(1000);
    expect(m.tight).toBe(false);
    expect(m.peers).toBe(true);
    // Three enabled cameras (cam0, garage, cam1) and two nodes with peer gap.
    expect(m.height).toBe(296);
    expect(m.cameras.map((c) => c.name)).toEqual(["cam0", "garage", "cam1"]);
    expect(m.nodes.map((n) => n.id)).toEqual(["lab", "phone"]);
    expect(m.storage.x + m.storage.w).toBeLessThanOrEqual(1000);
    expect(m.storage.x).toBeGreaterThan(m.nodes[0].x + m.nodes[0].w);
    expect(m.cameras[0].x + m.cameras[0].w).toBeLessThan(m.nodes[0].x);
  });

  it("switches to a tighter layout below 640 pixels", () => {
    const m = buildMap(makeOverview(), [], 360, NOW);
    expect(m.tight).toBe(true);
    expect(m.width).toBe(360);
    expect(m.storage.x + m.storage.w).toBeLessThanOrEqual(360);
    expect(m.nodes[0].x + m.nodes[0].w).toBeLessThanOrEqual(m.storage.x);
    expect(m.cameras[0].x + m.cameras[0].w).toBeLessThanOrEqual(m.nodes[0].x);
    // Tight boxes drop the extra words to fit.
    expect(m.cameras[0].sub).toBe("1.2 MB/s");
    expect(m.storage.line1).toBe("3.2 GB");
  });

  it("never goes narrower than 280 units", () => {
    expect(buildMap(makeOverview(), [], 100, NOW).width).toBe(280);
  });
});

describe("buildMap wires", () => {
  it("draws camera, storage and peer wires with kinds, widths and flow speeds", () => {
    const m = map();
    expect(m.wires.map((w) => w.kind)).toEqual(["in", "idle", "in", "out", "idle", "weak"]);

    const [cam0, garage, cam1, labOut, phoneOut, peer] = m.wires;
    expect(cam0.label).toBe("cam0 → lab\n1.2 MB/s");
    expect(cam0.flow).toBe(1_200_000);
    expect(cam0.strokeWidth).toBeGreaterThan(3);
    expect(cam0.ids).toEqual(["lab"]);

    expect(garage.label).toBe("garage → lab\nnot connected: connect refused");
    expect(garage.flow).toBeNull();
    expect(garage.strokeWidth).toBe(1.5);

    expect(cam1.label).toBe("cam1 → phone\n400 KB/s");
    expect(cam1.flow).toBe(400_000);

    expect(labOut.label).toBe("lab → S3 storage\n2.5 MB/s");
    expect(labOut.flow).toBe(2_500_000);
    expect(labOut.ids).toEqual(["lab"]);

    expect(phoneOut.label).toBe("phone → S3 storage\n0 KB/s");
    expect(phoneOut.kind).toBe("idle");
    expect(phoneOut.flow).toBeNull();

    expect(peer.label).toBe("lab ↔ phone\nLatency 13 ms\n2 hops\n15% of heartbeats lost");
    expect(peer.kind).toBe("weak");
    expect(peer.flow).toBe(1);
    expect(peer.strokeWidth).toBe(2.5);
    expect(peer.ids).toEqual(["lab", "phone"]);
  });

  it("labels the peer link between adjacent nodes with latency, hops and weak state", () => {
    const m = map();
    expect(m.peerLabels).toHaveLength(1);
    expect(m.peerLabels[0].text).toBe("13 ms · 2 hops · weak");
    expect(m.peerLabels[0].ids).toEqual(["lab", "phone"]);
  });

  it("treats a peer link as healthy below the thresholds", () => {
    const o = makeOverview();
    o.nodes[0].links = { phone: { rtt: 8.4, loss: 0.02, hops: 1 } };
    o.nodes[1].links = { lab: { rtt: 9.6, loss: 0.05, hops: 1 } };
    const m = buildMap(o, [], 1000, NOW);
    const peer = m.wires.find((w) => w.kind === "peer" || w.kind === "weak")!;
    expect(peer.kind).toBe("peer");
    expect(peer.label).toContain("Latency 9.6 ms");
    expect(m.peerLabels[0].text).toBe("9.6 ms · 1 hop");
  });

  it("marks a peer link weak on latency above 250 ms or loss above ten percent", () => {
    const slow = makeOverview();
    slow.nodes[0].links = { phone: { rtt: 300, loss: 0, hops: 1 } };
    slow.nodes[1].links = { lab: { rtt: 10, loss: 0, hops: 1 } };
    expect(buildMap(slow, [], 1000, NOW).wires.some((w) => w.kind === "weak" && w.label.includes("Latency 300 ms"))).toBe(true);

    const lossy = makeOverview();
    lossy.nodes[0].links = { phone: { rtt: 5, loss: 0.11, hops: 0 } };
    lossy.nodes[1].links = null;
    const peer = buildMap(lossy, [], 1000, NOW).wires.find((w) => w.kind === "weak")!;
    expect(peer.label).toContain("11% of heartbeats lost");
    expect(peer.label).toContain("direct");
  });

  it("keeps wire ids stable when a wire changes kind or earlier items shift", () => {
    const m = map();
    expect(m.wires.map((w) => w.id)).toEqual([
      "cam-cam0",
      "cam-garage",
      "cam-cam1",
      "out-lab",
      "out-phone",
      "peer-lab-phone",
    ]);
    expect(m.peerLabels[0].id).toBe("peer-label-lab-phone");

    const changed = makeOverview();
    changed.nodes[0].load = { ...changed.nodes[0].load!, upload: 0 };
    changed.storage.error = "quota exceeded";
    changed.cameras[0].active = "";
    changed.cameras[0].rate = 0;
    changed.cameras.find((c) => c.name === "garage")!.active = "lab";
    changed.nodes[0].links = { phone: { rtt: 8.4, loss: 0.02, hops: 1 } };
    changed.nodes[1].links = { lab: { rtt: 9.6, loss: 0.05, hops: 1 } };
    // Drop cam1 entirely so every wire after it shifts index too.
    changed.cameras = changed.cameras.filter((c) => c.name !== "cam1");
    const next = buildMap(changed, [], 1000, NOW);
    expect(next.wires.map((w) => w.id)).toEqual(["cam-cam0", "cam-garage", "out-lab", "out-phone", "peer-lab-phone"]);
    expect(next.wires.map((w) => w.kind)).toEqual(["idle", "in", "weak", "idle", "peer"]);
    expect(next.peerLabels[0].id).toBe("peer-label-lab-phone");
  });

  it("only draws a peer link when at least one side hears the other", () => {
    const o = makeOverview();
    o.nodes[0].links = null;
    o.nodes[1].links = null;
    const m = buildMap(o, [], 1000, NOW);
    expect(m.wires.some((w) => w.kind === "peer" || w.kind === "weak")).toBe(false);
    expect(m.peerLabels).toEqual([]);
  });

  it("draws no storage wires and says nothing is kept for discard storage", () => {
    const o: Overview = makeOverview();
    o.storage = { type: "discard", name: "Memory only", total: 0, used: 0, recordings: 0, bytes: 0 };
    const m = buildMap(o, [], 1000, NOW);
    expect(m.wires.filter((w) => w.ids.length === 1 && w.label.includes("storage"))).toEqual([]);
    expect(m.storage.line1).toBe("Nothing is kept");
    expect(m.storage.line2).toBe("0 files");
    expect(m.storage.hasTotal).toBe(false);
  });

  it("marks the self node's upload wire weak when storage is failing", () => {
    const o = makeOverview();
    o.storage.error = "quota exceeded";
    const m = buildMap(o, [], 1000, NOW);
    const toStorage = m.wires.filter((w) => w.label.includes("→ S3 storage"));
    expect(toStorage[0].kind).toBe("weak");
    expect(toStorage[1].kind).toBe("idle");
    expect(m.storage.line1).toBe("Uploads failing");
    expect(m.storage.label).toContain("quota exceeded");
  });

  it("skips the camera wire when its node is unknown but keeps the camera box", () => {
    const o = makeOverview();
    o.cameras = [{ name: "lostcam", owner: "ghost", active: "ghost", rate: 1000, motion: false, on: true }];
    o.nodes = [structuredClone(labNode)];
    o.mesh = false;
    const m = buildMap(o, [], 1000, NOW);
    expect(m.wires.some((w) => w.label.includes("lostcam"))).toBe(false);
    expect(m.cameras[0].label).toBe("lostcam\nRecorded by ghost");
    expect(m.cameras[0].ids).toEqual(["ghost"]);
  });

  it("does not draw peer links when the mesh is off", () => {
    const o = makeOverview();
    o.mesh = false;
    const m = buildMap(o, [], 1000, NOW);
    expect(m.peers).toBe(false);
    expect(m.wires.some((w) => w.kind === "peer" || w.kind === "weak")).toBe(false);
  });
});

describe("buildMap boxes", () => {
  it("describes camera boxes with motion and offline state", () => {
    const [cam0, garage, cam1] = map().cameras;
    expect(cam0).toMatchObject({ title: "cam0", sub: "Motion · 1.2 MB/s", motion: true, ids: ["lab"] });
    expect(cam0.label).toBe("cam0\nRecorded by lab\nMotion now");
    expect(garage).toMatchObject({ title: "garage", sub: "Offline", motion: false, ids: ["lab"] });
    expect(garage.label).toBe("garage\nRecorded by lab");
    expect(cam1).toMatchObject({ title: "cam1", sub: "400 KB/s", motion: false, ids: ["phone"] });
  });

  it("describes node boxes with state, meters, battery and pressure", () => {
    const [lab, phone] = map().nodes;
    expect(lab).toMatchObject({
      id: "lab",
      title: "lab",
      state: "1 stream · CPU 12%",
      more: "↓ 1.2 MB/s ↑ 2.5 MB/s",
      self: true,
      lost: false,
      cpu: 12.4,
      pressure: false,
    });
    expect(lab.memFrac).toBeCloseTo(150_000_000 / 256_000_000);
    expect(lab.label).toBe("Memory 150 MB of 256 MB\nlab (this one)\nMac\n1 stream · CPU 12%\n↓ 1.2 MB/s ↑ 2.5 MB/s");

    expect(phone).toMatchObject({
      id: "phone",
      state: "1 stream · CPU 40%",
      more: "Battery 80%",
      self: false,
      lost: false,
      cpu: 40,
      pressure: true,
    });
    expect(phone.label).toBe(
      "⚠ Memory pressure\nMemory 20 MB of 100 MB\nphone\nAndroid\n1 stream · CPU 40%\nBattery 80%",
    );
  });

  it("uses Aerie's own processor share when the machine's CPU use is unknown", () => {
    const o = makeOverview();
    o.nodes = [structuredClone(labNode)];
    o.nodes[0].load = { ...o.nodes[0].load!, cpu: -1, own: 7.5 };
    o.cameras = [];
    o.mesh = false;
    const [n] = buildMap(o, [], 1000, NOW).nodes;
    expect(n.state).toBe("0 streams · Aerie CPU 8%");
    expect(n.cpu).toBe(7.5);
    expect(n.label).toContain("0 streams · Aerie CPU 8%");
  });

  it("keeps a lost node as a faded dashed box without meters or wires", () => {
    const old: LostNode = { ...structuredClone(labNode), id: "old", self: false, lost: NOW - 30_000 };
    const lost = [old];
    const m = buildMap(makeOverview(), lost, 1000, NOW);
    expect(m.nodes.map((n) => n.id)).toEqual(["lab", "phone", "old"]);
    const box = m.nodes[2];
    expect(box).toMatchObject({ lost: true, self: false, state: "Lost 30 seconds ago", more: "", cpu: null, pressure: false });
    expect(box.label).toContain("Lost 30 seconds ago");
    expect(m.wires.some((w) => w.ids.includes("old"))).toBe(false);
  });

  it("describes the storage box with usage and free space", () => {
    const m = map();
    expect(m.storage).toMatchObject({
      title: "S3 storage",
      line1: "3.2 GB of video",
      line2: "60.0 GB free",
      hasTotal: true,
      ids: ["lab", "phone"],
    });
    expect(m.storage.share).toBeCloseTo(0.4);
    expect(m.storage.label).toBe("S3 storage · aerie\n12 recordings, 3.2 GB\n40.0 GB of 100.0 GB used");
  });
});

describe("isFaded", () => {
  const live = new Set(["lab", "phone"]);

  it("dims items that do not belong to the focused live node", () => {
    expect(isFaded(["phone"], "lab", live)).toBe(true);
    expect(isFaded([], "lab", live)).toBe(true);
    expect(isFaded(["lab"], "lab", live)).toBe(false);
    expect(isFaded(["lab", "phone"], "lab", live)).toBe(false);
  });

  it("dims nothing without a live focus", () => {
    expect(isFaded(["phone"], null, live)).toBe(false);
    expect(isFaded(["phone"], "ghost", live)).toBe(false);
  });
});
