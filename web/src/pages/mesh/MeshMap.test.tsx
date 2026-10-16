import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { makeOverview, NOW, labNode } from "./fixtures";
import MeshMap from "./MeshMap";
import type { LostNode, Overview } from "./types";
import { stubAntdEnvironment } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const labButtonName = /, lab \(this one\), Mac, 1 stream · CPU 12%, /;
const phoneButtonName = /, phone, Android, 1 stream · CPU 40%, /;

describe("MeshMap", () => {
  it("draws an accessible map of cameras, nodes, wires and storage", () => {
    const { container } = render(<MeshMap overview={makeOverview()} lost={[]} now={NOW} />);

    expect(screen.getByRole("group", { name: "Cameras, the devices that record them, and the storage" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: labButtonName })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: phoneButtonName })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "cam0, Recorded by lab, Motion now" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "cam0 → lab, 1.2 MB/s" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "garage → lab, not connected: connect refused" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "lab ↔ phone, Latency 13 ms, 2 hops, 15% of heartbeats lost" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /S3 storage · aerie, 12 recordings, 3\.2 GB, 40\.0 GB of 100\.0 GB used/ })).toBeInTheDocument();
    expect(screen.getByText("13 ms · 2 hops · weak")).toBeInTheDocument();

    // Traffic gets moving flow dashes; idle wires do not.
    expect(container.querySelectorAll(".mesh-flow")).toHaveLength(4);
    // Legend lists the wire and bar meanings, including the mesh link.
    for (const name of ["Camera video", "Uploads", "CPU bar", "Memory bar", "Mesh link, with latency", "Not connected"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
  });

  it("focuses a node's wires on click and clears the focus on a second click", () => {
    const { container } = render(<MeshMap overview={makeOverview()} lost={[]} now={NOW} />);
    const lab = screen.getByRole("button", { name: labButtonName });
    const phone = screen.getByRole("button", { name: phoneButtonName });
    const cam1 = screen.getByRole("img", { name: /cam1, Recorded by phone/ });
    const cam0 = screen.getByRole("img", { name: "cam0, Recorded by lab, Motion now" });
    const phoneOut = screen.getByRole("img", { name: "phone → S3 storage, 0 KB/s" });
    const storage = screen.getByRole("img", { name: /S3 storage · aerie/ });

    fireEvent.click(lab);
    expect(lab).toHaveAttribute("aria-pressed", "true");
    expect(phone).toHaveAttribute("aria-pressed", "false");
    expect(phone.getAttribute("class")).toContain("mesh-fade");
    expect(cam1.getAttribute("class")).toContain("mesh-fade");
    expect(phoneOut.getAttribute("class")).toContain("mesh-fade");
    // The focused node, its camera, its wires and the shared storage stay lit.
    expect(lab.getAttribute("class")).not.toContain("mesh-fade");
    expect(cam0.getAttribute("class")).not.toContain("mesh-fade");
    expect(storage.getAttribute("class")).not.toContain("mesh-fade");
    expect(screen.getByText(/Focused on/)).toBeInTheDocument();
    expect(container.querySelectorAll(".mesh-fade").length).toBeGreaterThan(0);

    fireEvent.click(lab);
    expect(lab).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelectorAll(".mesh-fade")).toHaveLength(0);
    expect(screen.queryByText(/Focused on/)).not.toBeInTheDocument();
  });

  it("supports keyboard focus with Enter and Space and clears with Show all", () => {
    const { container } = render(<MeshMap overview={makeOverview()} lost={[]} now={NOW} />);
    const lab = screen.getByRole("button", { name: labButtonName });
    const phone = screen.getByRole("button", { name: phoneButtonName });

    fireEvent.keyDown(lab, { key: "a" });
    expect(lab).toHaveAttribute("aria-pressed", "false");

    fireEvent.keyDown(lab, { key: "Enter" });
    expect(lab).toHaveAttribute("aria-pressed", "true");
    expect(phone.getAttribute("class")).toContain("mesh-fade");

    fireEvent.keyDown(lab, { key: " " });
    expect(lab).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelectorAll(".mesh-fade")).toHaveLength(0);

    fireEvent.keyDown(phone, { key: "Enter" });
    expect(phone).toHaveAttribute("aria-pressed", "true");
    expect(lab.getAttribute("class")).toContain("mesh-fade");

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(phone).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelectorAll(".mesh-fade")).toHaveLength(0);
  });

  it("shows a tooltip on pointer hover and on keyboard focus, and hides it on leave or blur", () => {
    render(<MeshMap overview={makeOverview()} lost={[]} now={NOW} />);
    const cam0 = screen.getByRole("img", { name: "cam0, Recorded by lab, Motion now" });
    const storage = screen.getByRole("img", { name: /S3 storage · aerie/ });

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.pointerMove(cam0, { clientX: 40, clientY: 50 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("cam0");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Recorded by lab");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Motion now");

    fireEvent.pointerLeave(cam0);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.focus(storage);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/S3 storage · aerie/);
    expect(screen.getByRole("tooltip")).toHaveTextContent("40.0 GB of 100.0 GB used");

    fireEvent.blur(storage);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("shows a wire's rate and node's pressure in the tooltip", () => {
    render(<MeshMap overview={makeOverview()} lost={[]} now={NOW} />);
    const wire = screen.getByRole("img", { name: "lab → S3 storage, 2.5 MB/s" });
    fireEvent.pointerMove(wire, { clientX: 100, clientY: 100 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("lab → S3 storage");
    expect(screen.getByRole("tooltip")).toHaveTextContent("2.5 MB/s");
    fireEvent.pointerLeave(wire);

    const phone = screen.getByRole("button", { name: phoneButtonName });
    fireEvent.focus(phone);
    expect(screen.getByRole("tooltip")).toHaveTextContent("⚠ Memory pressure");
    fireEvent.blur(phone);
  });

  it("keeps a lost node as a dashed, non-clickable box for a while", () => {
    const old: LostNode = { ...structuredClone(labNode), id: "old-box", self: false, lost: NOW - 30_000 };
    const { container } = render(<MeshMap overview={makeOverview()} lost={[old]} now={NOW} />);

    expect(screen.getByText("Lost 30 seconds ago")).toBeInTheDocument();
    expect(container.querySelectorAll(".mesh-lost")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /old-box/ })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /old-box, Mac, Lost 30 seconds ago/ })).toBeInTheDocument();
  });

  it("updates a focused wire's tooltip when a later poll changes its rate", () => {
    const first = makeOverview();
    const { rerender } = render(<MeshMap overview={first} lost={[]} now={NOW} />);
    const wire = screen.getByRole("img", { name: "lab → S3 storage, 2.5 MB/s" });
    fireEvent.focus(wire);
    expect(screen.getByRole("tooltip")).toHaveTextContent("lab → S3 storage");
    expect(screen.getByRole("tooltip")).toHaveTextContent("2.5 MB/s");

    const next = makeOverview();
    next.nodes[0].load = { ...next.nodes[0].load, upload: 5_000_000 };
    rerender(<MeshMap overview={next} lost={[]} now={NOW + 2000} />);
    expect(screen.getByRole("img", { name: "lab → S3 storage, 5.0 MB/s" })).toBeInTheDocument();
    expect(screen.getByRole("tooltip")).toHaveTextContent("5.0 MB/s");
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("2.5 MB/s");
  });

  it("keeps focus and tooltip on a wire when its kind changes on a later poll", () => {
    const first = makeOverview();
    const { rerender } = render(<MeshMap overview={first} lost={[]} now={NOW} />);
    const wire = screen.getByRole("img", { name: "lab → S3 storage, 2.5 MB/s" });
    wire.focus();
    fireEvent.focus(wire);
    expect(document.activeElement).toBe(wire);
    expect(screen.getByRole("tooltip")).toHaveTextContent("2.5 MB/s");

    // Upload stops: the kind flips from out to idle; the same element stays mounted and focused.
    const second = makeOverview();
    second.nodes[0].load = { ...second.nodes[0].load!, upload: 0 };
    rerender(<MeshMap overview={second} lost={[]} now={NOW + 2000} />);
    const updated = screen.getByRole("img", { name: "lab → S3 storage, 0 KB/s" });
    expect(updated).toBe(wire);
    expect(updated.querySelector(".mesh-wire")?.getAttribute("class")).toContain("idle");
    expect(document.activeElement).toBe(updated);
    expect(screen.getByRole("tooltip")).toHaveTextContent("lab → S3 storage");
    expect(screen.getByRole("tooltip")).toHaveTextContent("0 KB/s");
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("2.5 MB/s");
  });

  it("keeps focus on camera and peer wires through in↔idle and weak↔peer changes", () => {
    const first = makeOverview();
    const { rerender } = render(<MeshMap overview={first} lost={[]} now={NOW} />);
    const camWire = screen.getByRole("img", { name: "cam0 → lab, 1.2 MB/s" });
    camWire.focus();
    fireEvent.focus(camWire);
    expect(document.activeElement).toBe(camWire);
    expect(screen.getByRole("tooltip")).toHaveTextContent("1.2 MB/s");

    const cameraOff = makeOverview();
    cameraOff.cameras[0].active = "";
    cameraOff.cameras[0].rate = 0;
    rerender(<MeshMap overview={cameraOff} lost={[]} now={NOW + 2000} />);
    const camIdle = screen.getByRole("img", { name: "cam0 → lab, not connected" });
    expect(camIdle).toBe(camWire);
    expect(camIdle.querySelector(".mesh-wire")?.getAttribute("class")).toContain("idle");
    expect(document.activeElement).toBe(camIdle);
    expect(screen.getByRole("tooltip")).toHaveTextContent("not connected");

    const peerWire = screen.getByRole("img", { name: /lab ↔ phone, Latency 13 ms/ });
    peerWire.focus();
    fireEvent.focus(peerWire);
    expect(document.activeElement).toBe(peerWire);
    expect(screen.getByRole("tooltip")).toHaveTextContent("15% of heartbeats lost");

    const healthy = makeOverview();
    healthy.nodes[0].links = { phone: { rtt: 8.4, loss: 0.02, hops: 1 } };
    healthy.nodes[1].links = { lab: { rtt: 9.6, loss: 0.05, hops: 1 } };
    rerender(<MeshMap overview={healthy} lost={[]} now={NOW + 4000} />);
    const peer = screen.getByRole("img", { name: /lab ↔ phone, Latency 9\.6 ms, 1 hop, 5% of heartbeats lost/ });
    expect(peer).toBe(peerWire);
    expect(peer.querySelector(".mesh-wire")?.getAttribute("class")).toContain("peer");
    expect(peer.querySelector(".mesh-wire")?.getAttribute("class")).not.toContain("weak");
    expect(document.activeElement).toBe(peer);
    expect(screen.getByRole("tooltip")).toHaveTextContent("5% of heartbeats lost");
  });

  it("clamps the tooltip inside the map using its measured size", () => {
    const { container } = render(<MeshMap overview={makeOverview()} lost={[]} now={NOW} />);
    const svg = container.querySelector("svg")!;
    const [, , width, height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    const cam0 = screen.getByRole("img", { name: "cam0, Recorded by lab, Motion now" });

    fireEvent.pointerMove(cam0, { clientX: width - 2, clientY: height - 2 });
    const tip = screen.getByRole("tooltip");
    Object.defineProperties(tip, {
      offsetWidth: { configurable: true, value: 260 },
      offsetHeight: { configurable: true, value: 130 },
    });
    // Trigger a fresh tip placement now that the measured size is known.
    fireEvent.pointerMove(cam0, { clientX: width - 2, clientY: height - 2 });

    expect(tip.style.left).toBe(`${width - 260 - 6}px`);
    expect(tip.style.top).toBe(`${height - 130 - 6}px`);
    expect(parseFloat(tip.style.left)).toBeGreaterThanOrEqual(4);
    expect(parseFloat(tip.style.top)).toBeGreaterThanOrEqual(4);
    expect(parseFloat(tip.style.left) + 260).toBeLessThanOrEqual(width);
    expect(parseFloat(tip.style.top) + 130).toBeLessThanOrEqual(height);
  });

  it("keeps focus on a node that flaps away and restores it when the node returns", () => {
    const overview = makeOverview();
    const { rerender, container } = render(<MeshMap overview={overview} lost={[]} now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: phoneButtonName }));
    expect(screen.getByRole("button", { name: phoneButtonName })).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelectorAll(".mesh-fade").length).toBeGreaterThan(0);

    const withoutPhone: Overview = {
      ...makeOverview(),
      nodes: [structuredClone(labNode)],
      cameras: makeOverview().cameras.slice(0, 1),
    };
    rerender(<MeshMap overview={withoutPhone} lost={[]} now={NOW} />);
    expect(screen.queryByText(/Focused on/)).not.toBeInTheDocument();
    expect(container.querySelectorAll(".mesh-fade")).toHaveLength(0);

    rerender(<MeshMap overview={overview} lost={[]} now={NOW} />);
    expect(screen.getByRole("button", { name: phoneButtonName })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: labButtonName }).getAttribute("class")).toContain("mesh-fade");
    expect(screen.getByText(/Focused on/)).toBeInTheDocument();
  });

  it("uses the blue accent for the CPU bar legend swatch and teal for memory", () => {
    render(<MeshMap overview={makeOverview()} lost={[]} now={NOW} />);
    const cpuSwatch = screen.getByText("CPU bar").querySelector("i")!;
    const memSwatch = screen.getByText("Memory bar").querySelector("i")!;
    expect(cpuSwatch.getAttribute("style")).toContain("--m-accent-bar");
    expect(memSwatch.getAttribute("style")).toContain("--m-link");
  });

  it("hides the mesh link legend entry when there is no mesh", () => {
    const single: Overview = {
      ...makeOverview(),
      mesh: false,
      nodes: [structuredClone(labNode)],
      cameras: makeOverview().cameras.slice(0, 1),
    };
    render(<MeshMap overview={single} lost={[]} now={NOW} />);
    expect(screen.queryByText("Mesh link, with latency")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /phone/ })).not.toBeInTheDocument();
  });
});
