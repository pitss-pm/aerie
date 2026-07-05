import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import MeshPanel from "./MeshPanel";
import { richOverview, richStatus, stubViewportWidth } from "../../test/systemFixtures";
import { stubAntdEnvironment } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mesh = richStatus.mesh!;

describe("MeshPanel", () => {
  it("renders the empty state when no members are reported", () => {
    render(<MeshPanel mesh={{ members: [], stats: { sent: 0, received: 0, rejected: 0 } }} />);
    expect(screen.getByRole("heading", { name: "Mesh" })).toBeInTheDocument();
    expect(screen.getByText("0 members")).toBeInTheDocument();
    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
    expect(screen.getByText("Heartbeats: 0 sent · 0 received · 0 rejected")).toBeInTheDocument();
  });

  it("renders mobile member cards with tags, load, links and expandable detail", () => {
    render(<MeshPanel mesh={mesh} overview={richOverview} />);
    expect(screen.getByRole("heading", { name: "Mesh" })).toBeInTheDocument();
    expect(screen.getByText("2 members")).toBeInTheDocument();
    expect(screen.getByText("failure timeout 15s")).toBeInTheDocument();
    expect(screen.getByText("Heartbeats: 20 sent · 18 received · 2 rejected")).toBeInTheDocument();
    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(screen.getByText("edge")).toBeInTheDocument();
    expect(screen.getByText("this node")).toBeInTheDocument();
    expect(screen.getByText("leader")).toBeInTheDocument();
    expect(screen.getByText("draining")).toBeInTheDocument();
    expect(screen.getByText("edge · 2.5 ms · 5% loss · 1 hop")).toBeInTheDocument();
    expect(screen.getByText("alpha · 3.5 ms · 1 hop")).toBeInTheDocument();
    expect(screen.getAllByText("linux").length).toBeGreaterThan(0);
    expect(screen.getAllByText("android").length).toBeGreaterThan(0);
    expect(screen.getByText("12% (Aerie 1.5%)")).toBeInTheDocument();
    expect(screen.getByText("40% (Aerie 5.0%)")).toBeInTheDocument();
    expect(screen.getByText("250.0 MB of 1.0 GB")).toBeInTheDocument();
    expect(screen.getByText("100.0 MB of 500.0 MB · pressure")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show node details for edge" }));
    expect(screen.getByText("Identity and heartbeat")).toBeInTheDocument();
    expect(screen.getByText("Load and traffic")).toBeInTheDocument();
    expect(screen.getByText("Recent uploads from this node")).toBeInTheDocument();
    expect(screen.getByText("192.0.2.20:5000")).toBeInTheDocument();
    expect(screen.getByText("Battery")).toBeInTheDocument();
    expect(screen.getByText("80% · charging")).toBeInTheDocument();
    // The edge member's log came with the overview node, not the member advert.
    expect(screen.getByText("cam1/2026/12/22/clip_m64.ts")).toBeInTheDocument();
  });

  it("renders a table on wide screens and expands node details", () => {
    stubViewportWidth(1440);
    render(<MeshPanel mesh={mesh} overview={richOverview} />);
    for (const title of ["Node", "Platform", "CPU", "Memory", "Upload", "Traffic", "Active cameras", "Links"]) {
      expect(screen.getByRole("columnheader", { name: title })).toBeInTheDocument();
    }
    expect(screen.getByText("this node")).toBeInTheDocument();
    expect(screen.getByText("leader")).toBeInTheDocument();
    expect(screen.getByText("draining")).toBeInTheDocument();
    expect(screen.getByText("battery 80% · charging")).toBeInTheDocument();
    expect(screen.getByText("12%")).toBeInTheDocument();
    expect(screen.getByText("Aerie 1.5% · 8 cores")).toBeInTheDocument();
    expect(screen.getByText("40%")).toBeInTheDocument();
    expect(screen.getByText("Aerie 5.0% · 4 cores")).toBeInTheDocument();
    expect(screen.getAllByText(/250\.0 MB/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/of 1\.0 GB/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("pressure").length).toBeGreaterThan(0);
    expect(screen.getByText("150 KB/s")).toBeInTheDocument();
    expect(screen.getByText("80 KB/s")).toBeInTheDocument();
    expect(screen.getByText("↓ 1.0 GB")).toBeInTheDocument();
    expect(screen.getByText("↑ 800.0 MB sent")).toBeInTheDocument();
    expect(screen.getByText("↓ 500.0 MB")).toBeInTheDocument();
    expect(screen.getByText("↑ 450.0 MB sent")).toBeInTheDocument();
    expect(screen.getByText("cam0")).toBeInTheDocument();
    expect(screen.getByText("cam1")).toBeInTheDocument();
    expect(screen.getByText("edge · 2.5 ms · 5% loss · 1 hop")).toBeInTheDocument();
    expect(screen.getByText("alpha · 3.5 ms · 1 hop")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show node details for alpha" }));
    expect(screen.getByText("Identity and heartbeat")).toBeInTheDocument();
    expect(screen.getByText("gpu")).toBeInTheDocument();
    expect(screen.getByText("cam0/2026/12/22/alpha_m64.ts")).toBeInTheDocument();
    expect(screen.getByText("0.12 s")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide node details for alpha" })).toBeInTheDocument();
  });

  it("shows no peers when links are missing and marks standalone members", () => {
    const only = {
      members: [{ id: "solo", self: true, platform: "darwin", weight: 1, mem_budget: 1000, load: { cores: 4, cpu: -1, own: 0.5, upload: 0, mem_used: 100, received: 100, sent: 50 } }],
      stats: { sent: 1, received: 1, rejected: 0 },
    };
    render(<MeshPanel mesh={only} />);
    expect(screen.getByText("leader")).toBeInTheDocument();
    expect(screen.getByText("no peers")).toBeInTheDocument();
    expect(screen.getByText("Aerie 0.5%")).toBeInTheDocument();
  });
});
