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
