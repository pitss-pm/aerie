import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeAloneOverview, makeOverview, NOW } from "./fixtures";
import Mesh from "./Mesh";
import { Sparkline } from "./NodeCards";
import { fileName, truncate } from "./format";
import type { Sample } from "./tracking";
import type { Overview } from "./types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function cardByTitle(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { level: 2, name: title });
  const card = heading.closest(".ant-card");
  if (!card) throw new Error(`no card titled ${title}`);
  return card as HTMLElement;
}

function nodeCard(id: string): HTMLElement {
  const name = screen.getByText(id, { selector: ".mesh-node-id" });
  const card = name.closest(".ant-card");
  if (!card) throw new Error(`no node card for ${id}`);
  return card as HTMLElement;
}

describe("Mesh page with a two-node mesh", () => {
  beforeEach(() => {
    stubFetch((url) => {
      if (url === "/api/aerie/overview") return jsonResponse(makeOverview());
      throw new Error(`unexpected request ${url}`);
    });
  });

  it("shows the summary tiles", async () => {
    render(<Mesh />);
    await screen.findByText("Wire map");

    const summary = screen.getByLabelText("Summary");
    expect(within(summary).getByText("2")).toBeInTheDocument();
    expect(within(summary).getByText("devices")).toBeInTheDocument();
    expect(within(summary).getByText("2 of 3")).toBeInTheDocument();
    expect(within(summary).getByText("cameras recording")).toBeInTheDocument();
    expect(within(summary).getByText("1.6 MB/s")).toBeInTheDocument();
    expect(within(summary).getByText("camera video")).toBeInTheDocument();
    expect(within(summary).getByText("2.5 MB/s")).toBeInTheDocument();
    expect(within(summary).getByText("to S3 storage")).toBeInTheDocument();
  });

  it("renders both node cards with badges, meters and both charts", async () => {
    render(<Mesh />);
    await screen.findByText("Wire map");
    expect(screen.getByText("Devices")).toBeInTheDocument();
    expect(screen.getByText("2 devices")).toBeInTheDocument();

    const lab = nodeCard("lab");
    expect(within(lab).getByText("Mac")).toBeInTheDocument();
    expect(within(lab).getByText("this device")).toBeInTheDocument();
    expect(within(lab).getByText("leader")).toBeInTheDocument();
    expect(within(lab).queryByText("no motion detection")).not.toBeInTheDocument();
    expect(within(lab).queryByText("handing over its cameras")).not.toBeInTheDocument();

    // Single-series processor chart has no colour swatch; the network chart has two.
    const labCharts = lab.querySelectorAll(".mesh-chart");
    expect(labCharts).toHaveLength(2);
    expect(labCharts[0].querySelectorAll("i")).toHaveLength(0);
    expect(labCharts[0].querySelectorAll(".mesh-key i")).toHaveLength(0);
    expect(labCharts[1].querySelectorAll(".mesh-key i")).toHaveLength(2);

    expect(within(lab).getByText("Download (Aerie)")).toBeInTheDocument();
    expect(within(lab).getByText("Upload (Aerie)")).toBeInTheDocument();
    expect(within(lab).getByText("1.2 MB/s")).toBeInTheDocument();
    expect(within(lab).getByText("2.5 MB/s")).toBeInTheDocument();
    expect(within(lab).getByText("1, 1.2 MB/s")).toBeInTheDocument();
    expect(within(lab).getByText("cam0")).toBeInTheDocument();
    expect(within(lab).getByText("5")).toBeInTheDocument();
    expect(within(lab).getByText("1 camera, 1 device, 2 browsers or apps, 1 live view")).toBeInTheDocument();
    expect(within(lab).getByText(/150 MB of 256 MB/)).toBeInTheDocument();
    expect(within(lab).getByText("✓ None")).toBeInTheDocument();
    expect(within(lab).getByText("↓ 100 MB from cameras, ↑ 50 MB to storage")).toBeInTheDocument();
    expect(within(lab).getByText("12 MB waiting, 1 file sending")).toBeInTheDocument();
    expect(within(lab).getByText(/100\.0 GB free of 500\.0 GB/)).toBeInTheDocument();
    expect(within(lab).getByText("1 KB/s read, 2 KB/s written")).toBeInTheDocument();
    expect(within(lab).getByText("Running for")).toBeInTheDocument();
    expect(within(lab).getByText("2 minutes")).toBeInTheDocument();
    expect(within(lab).queryByText("Last heard")).not.toBeInTheDocument();
    expect(within(lab).getByRole("img", { name: "Processor use" })).toBeInTheDocument();
    expect(within(lab).getByRole("img", { name: "Network" })).toBeInTheDocument();
    expect(within(lab).getByText("CPU 12%")).toBeInTheDocument();
    expect(within(lab).getByText("Down 1.2 MB/s")).toBeInTheDocument();
    expect(within(lab).getByText("Up 2.5 MB/s")).toBeInTheDocument();
    expect(within(lab).getAllByText("5 min")).toHaveLength(2);

    const phone = nodeCard("phone");
    expect(within(phone).getByText("Android")).toBeInTheDocument();
    expect(within(phone).getByText("handing over its cameras")).toBeInTheDocument();
    expect(within(phone).getByText("no motion detection")).toBeInTheDocument();
    expect(within(phone).queryByText("this device")).not.toBeInTheDocument();
    expect(within(phone).queryByText("leader")).not.toBeInTheDocument();
    expect(within(phone).getByText("Battery")).toBeInTheDocument();
    expect(within(phone).getByText("80%")).toBeInTheDocument();
    expect(within(phone).getByText("Download")).toBeInTheDocument();
    expect(within(phone).getByText("Upload")).toBeInTheDocument();
    expect(within(phone).getByText("300 KB/s")).toBeInTheDocument();
    expect(within(phone).getByText("120 KB/s")).toBeInTheDocument();
    expect(within(phone).getByText("1, 400 KB/s")).toBeInTheDocument();
    expect(within(phone).getByText("2")).toBeInTheDocument();
    expect(within(phone).getByText("1 camera, 1 device")).toBeInTheDocument();
    expect(within(phone).getByText(/20 MB of 100 MB/)).toBeInTheDocument();
    expect(within(phone).getByText("⚠ Short of memory")).toBeInTheDocument();
    expect(within(phone).getByText("Seen for")).toBeInTheDocument();
    expect(within(phone).getByText("5 minutes")).toBeInTheDocument();
    expect(within(phone).getByText("Last heard")).toBeInTheDocument();
    expect(within(phone).getByText("just now")).toBeInTheDocument();
    expect(within(phone).getByText("Address")).toBeInTheDocument();
    expect(within(phone).getByText("192.168.1.5")).toBeInTheDocument();
    expect(within(phone).getByText("CPU 40%")).toBeInTheDocument();
    expect(within(phone).queryByText("Disk space")).not.toBeInTheDocument();
    expect(within(phone).queryByText("Upload queue")).not.toBeInTheDocument();
  });

  it("renders the links, cameras, queues, uploads and log tables", async () => {
    render(<Mesh />);
    await screen.findByText("Wire map");

    const links = cardByTitle("Links");
    for (const head of ["Measured by", "About", "Latency", "Hops", "Heartbeats lost"]) {
      expect(within(links).getByRole("columnheader", { name: head })).toBeInTheDocument();
    }
    expect(within(links).getByText("8.4 ms")).toBeInTheDocument();
    expect(within(links).getByText("13 ms")).toBeInTheDocument();
    expect(within(links).getByText("2%")).toBeInTheDocument();
    expect(within(links).getByText("⚠ 15%")).toBeInTheDocument();
    expect(within(links).getAllByText("2 hops")).toHaveLength(2);

    const cams = cardByTitle("Cameras");
    for (const head of ["Camera", "Recorded by", "Video", "In memory", "Upload queue", "Motion", "State"]) {
      expect(within(cams).getByRole("columnheader", { name: head })).toBeInTheDocument();
    }
    expect(within(cams).getByText("garage")).toBeInTheDocument();
    expect(within(cams).getByText("cam3")).toBeInTheDocument();
    expect(within(cams).getAllByText("✓ Recording")).toHaveLength(2);
    expect(within(cams).getByText("✕ connect refused")).toBeInTheDocument();
    expect(within(cams).getByText("Off")).toBeInTheDocument();
    expect(within(cams).getByText("150 MB (25 MB to upload)")).toBeInTheDocument();
    expect(within(cams).getByText("2 files ready, 1 sending, 1 staged, 1 failure")).toBeInTheDocument();
    expect(within(cams).getByText("Now")).toBeInTheDocument();

    const queues = cardByTitle("Queues by camera");
    expect(
      within(queues).getByText("What each camera holds in memory and has left to upload on its device."),
    ).toBeInTheDocument();
    for (const head of ["Device", "Camera", "In memory", "Waiting to upload", "Ready to send", "Sending", "Uploaded", "Failures"]) {
      expect(within(queues).getByRole("columnheader", { name: head })).toBeInTheDocument();
    }
    expect(within(queues).getByText("cam0")).toBeInTheDocument();
    expect(within(queues).getByText("cam9")).toBeInTheDocument();
    expect(within(queues).getByText("150 MB")).toBeInTheDocument();
    expect(within(queues).getByText("25 MB (2 recordings)")).toBeInTheDocument();
    expect(within(queues).getByText("10 MB")).toBeInTheDocument();
    expect(within(queues).getByText("1 file")).toBeInTheDocument();
    expect(within(queues).getByText("3.0 GB")).toBeInTheDocument();
    expect(within(queues).getByText("2 failures")).toBeInTheDocument();
    expect(within(queues).getByText("5 MB")).toBeInTheDocument();

    const uploading = cardByTitle("Uploads in progress");
    expect(within(uploading).getByRole("columnheader", { name: "Camera" })).toBeInTheDocument();
    expect(within(uploading).getByText("cam0")).toBeInTheDocument();
    const shortUpload = truncate(fileName("cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m11_recording_long_name.ts"), 34);
    expect(within(uploading).getByText(shortUpload)).toBeInTheDocument();
    expect(within(uploading).getByText("1 MB of 4 MB")).toBeInTheDocument();
    expect(within(uploading).getByText("45 seconds ago")).toBeInTheDocument();
    expect(within(uploading).getByText("2")).toBeInTheDocument();

    const log = cardByTitle("Upload log");
    for (const head of ["When", "Camera", "File", "Result", "Size", "Took"]) {
      expect(within(log).getByRole("columnheader", { name: head })).toBeInTheDocument();
    }
    expect(within(log).getByText("✓ Sent")).toBeInTheDocument();
    expect(within(log).getByText("✕ HTTP 500")).toBeInTheDocument();
    expect(within(log).getByText("0.50 s")).toBeInTheDocument();
    expect(within(log).getByText("0.80 s")).toBeInTheDocument();
    expect(within(log).getByText(truncate(fileName("cam0/2026/12/22/02/20261222T023723.134Z_lab_1_m10.ts"), 30))).toBeInTheDocument();
    expect(within(log).getByText(truncate(fileName("cam1/2026/12/22/02/20261222T023100.000Z_phone_1_m9.ts"), 30))).toBeInTheDocument();

    // A mesh does not show the works-alone note.
    expect(screen.queryByText("This device works alone.")).not.toBeInTheDocument();
  });

  it("draws the wire map inside its card", async () => {
    render(<Mesh />);
    await screen.findByText("Wire map");
    const map = cardByTitle("Wire map");
    expect(within(map).getByRole("group", { name: "Cameras, the devices that record them, and the storage" })).toBeInTheDocument();
    expect(within(map).getByRole("button", { name: /, lab \(this one\), Mac, 1 stream · CPU 12%, / })).toBeInTheDocument();
    expect(within(map).getByText("Mesh link, with latency")).toBeInTheDocument();
  });

  it("uses one h1, h2 section headings and an h3 node id inside a labelled region", async () => {
    render(<Mesh />);
    await screen.findByText("Wire map");

    expect(screen.getByRole("heading", { level: 1, name: "Mesh" })).toBeInTheDocument();
    for (const name of ["Wire map", "Devices", "Links", "Cameras", "Queues by camera", "Uploads in progress", "Upload log"]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    const lab = screen.getByRole("region", { name: "lab" });
    expect(within(lab).getByRole("heading", { level: 3, name: "lab" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "phone" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Wire map" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Cameras" })).toBeInTheDocument();
  });
});

describe("Mesh node badges", () => {
  it("omits the platform tag when the platform is missing or empty", async () => {
    for (const platform of [undefined, ""]) {
      const o = makeOverview();
      o.nodes = [{ ...structuredClone(o.nodes[0]), platform }];
      stubFetch(() => jsonResponse(o));
      const { unmount } = render(<Mesh />);
      await screen.findByText("Wire map");
      const lab = nodeCard("lab");
      expect(within(lab).queryByText("unknown")).not.toBeInTheDocument();
      expect(within(lab).queryByText("Mac")).not.toBeInTheDocument();
      expect(within(lab).queryByText("this device")).toBeInTheDocument();
      expect(within(lab).queryByText("leader")).toBeInTheDocument();
      const tags = [...lab.querySelectorAll(".mesh-badges .ant-tag")].map((t) => t.textContent);
      expect(tags).toEqual(["this device", "leader"]);
      unmount();
    }
  });

  it("keeps unknown non-empty platform ids and maps known ones", async () => {
    const o = makeOverview();
    o.nodes = [{ ...structuredClone(o.nodes[0]), platform: "plan9" }];
    stubFetch(() => jsonResponse(o));
    render(<Mesh />);
    await screen.findByText("Wire map");
    expect(within(nodeCard("lab")).getByText("plan9")).toBeInTheDocument();
  });

  it("shows a mesh leader on a single-node mesh", async () => {
    const o = makeOverview();
    o.nodes = [structuredClone(o.nodes[0])];
    stubFetch(() => jsonResponse(o));
    render(<Mesh />);
    await screen.findByText("Wire map");
    const lab = nodeCard("lab");
    expect(within(lab).getByText("leader")).toBeInTheDocument();
    expect(within(lab).getByText("Mac")).toBeInTheDocument();
  });
});

describe("Mesh node temperature and battery", () => {
  it("shows the temperature row and marks a hot machine", async () => {
    const warm = makeOverview();
    warm.nodes[0].load = { ...warm.nodes[0].load!, temp: 72.4 };
    stubFetch(() => jsonResponse(warm));
    const first = render(<Mesh />);
    await screen.findByText("Wire map");
    let lab = nodeCard("lab");
    expect(within(lab).getByText("Temperature")).toBeInTheDocument();
    expect(within(lab).getByText("72 °C")).toBeInTheDocument();
    first.unmount();

    const hot = makeOverview();
    hot.nodes[0].load = { ...hot.nodes[0].load!, temp: 91 };
    stubFetch(() => jsonResponse(hot));
    render(<Mesh />);
    await screen.findByText("Wire map");
    lab = nodeCard("lab");
    expect(within(lab).getByText("⚠ 91 °C, hot")).toHaveClass("mesh-bad");
  });

  it("hides the temperature row when the node reports none", async () => {
    for (const temp of [undefined, -1, 0]) {
      const o = makeOverview();
      o.nodes[0].load = { ...o.nodes[0].load!, temp };
      stubFetch(() => jsonResponse(o));
      const { unmount } = render(<Mesh />);
      await screen.findByText("Wire map");
      expect(within(nodeCard("lab")).queryByText("Temperature")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("marks a low battery and its meter, but not while charging", async () => {
    const low = makeOverview();
    low.nodes[1].battery = { level: 10, charging: false };
    stubFetch(() => jsonResponse(low));
    const first = render(<Mesh />);
    await screen.findByText("Wire map");
    let phone = nodeCard("phone");
    expect(within(phone).getByText("10%, low")).toBeInTheDocument();
    expect(within(phone).getByRole("meter", { name: "Battery level" })).toHaveClass("low");
    first.unmount();

    const charging = makeOverview();
    charging.nodes[1].battery = { level: 10, charging: true };
    stubFetch(() => jsonResponse(charging));
    render(<Mesh />);
    await screen.findByText("Wire map");
    phone = nodeCard("phone");
    expect(within(phone).getByText("10%, charging")).toBeInTheDocument();
    expect(within(phone).getByRole("meter", { name: "Battery level" })).not.toHaveClass("low");
  });

  it("hides the battery row on a node without one", async () => {
    const o = makeOverview();
    o.nodes[1].battery = undefined;
    stubFetch(() => jsonResponse(o));
    render(<Mesh />);
    await screen.findByText("Wire map");
    expect(within(nodeCard("phone")).queryByText("Battery")).not.toBeInTheDocument();
  });
});

describe("Sparkline hover readout", () => {
  it("recomputes the readout from the current points when a later poll updates them", () => {
    const points: Sample[] = [
      { at: NOW - 20_000, cpu: 10, in: 0, out: 0 },
      { at: NOW, cpu: 20, in: 0, out: 0 },
    ];
    const series = [{ key: "cpu" as const, color: "var(--m-in)", name: "CPU 20%" }];
    const readout = (p: Sample) => `${(p.cpu ?? 0).toFixed(0)}%`;
    const { rerender } = render(
      <Sparkline label="Processor use" series={series} points={points} top={100} readout={readout} now={NOW} />,
    );
    const svg = screen.getByRole("img", { name: "Processor use" });
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 300,
      height: 44,
      right: 300,
      bottom: 44,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.pointerMove(svg, { clientX: 300, clientY: 10 });
    expect(screen.getByText(/ · 20%$/)).toBeInTheDocument();

    const next: Sample[] = [
      { at: NOW - 20_000, cpu: 10, in: 0, out: 0 },
      { at: NOW, cpu: 20, in: 0, out: 0 },
      { at: NOW + 2000, cpu: 75, in: 0, out: 0 },
    ];
    rerender(
      <Sparkline
        label="Processor use"
        series={[{ key: "cpu", color: "var(--m-in)", name: "CPU 75%" }]}
        points={next}
        top={100}
        readout={readout}
        now={NOW + 2000}
      />,
    );
    expect(screen.getByText(/ · 75%$/)).toBeInTheDocument();
    expect(screen.queryByText(/ · 20%$/)).not.toBeInTheDocument();
  });
});

describe("Mesh page loading state", () => {
  it("announces Loading… and marks the page busy until the first overview arrives", async () => {
    let resolve!: (r: Response) => void;
    const pending = new Promise<Response>((res) => {
      resolve = res;
    });
    stubFetch(() => pending);
    const { container } = render(<Mesh />);

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading…");
    expect(container.querySelector(".mesh-page")).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      resolve(jsonResponse(makeOverview()));
    });
    await screen.findByText("Wire map");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(container.querySelector(".mesh-page")).toHaveAttribute("aria-busy", "false");
  });

  it("shows the Refresh button spinner and aria-busy while a manual refresh is pending, then clears on success", async () => {
    let resolveSecond!: (r: Response) => void;
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      if (calls === 1) return jsonResponse(makeOverview());
      return new Promise<Response>((res) => {
        resolveSecond = res;
      });
    });
    const user = userEvent.setup();
    const { container } = render(<Mesh />);
    await screen.findByText("Wire map");
    const page = container.querySelector(".mesh-page")!;
    const button = screen.getByRole("button", { name: "Refresh now" });
    expect(page).toHaveAttribute("aria-busy", "false");
    expect(button.querySelector(".ant-btn-loading-icon")).toBeNull();

    await user.click(button);
    await waitFor(() => expect(calls).toBe(2));
    expect(page).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveClass("ant-btn-loading");
    expect(button.querySelector(".ant-btn-loading-icon")).not.toBeNull();

    await act(async () => {
      resolveSecond(jsonResponse(makeOverview()));
    });
    await waitFor(() => expect(page).toHaveAttribute("aria-busy", "false"));
    expect(button).not.toHaveClass("ant-btn-loading");
    expect(button.querySelector(".ant-btn-loading-icon")).toBeNull();
  });

  it("clears the Refresh loading state when a manual refresh fails", async () => {
    let rejectSecond!: (e: Error) => void;
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      if (calls === 1) return jsonResponse(makeOverview());
      return new Promise<Response>((_, rej) => {
        rejectSecond = rej;
      });
    });
    const user = userEvent.setup();
    const { container } = render(<Mesh />);
    await screen.findByText("Wire map");
    const page = container.querySelector(".mesh-page")!;
    const button = screen.getByRole("button", { name: "Refresh now" });

    await user.click(button);
    await waitFor(() => expect(calls).toBe(2));
    expect(page).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveClass("ant-btn-loading");

    await act(async () => {
      rejectSecond(new Error("network down"));
    });
    await waitFor(() => expect(page).toHaveAttribute("aria-busy", "false"));
    expect(button).not.toHaveClass("ant-btn-loading");
    expect(screen.getByText(/Showing the last answer received\./)).toBeInTheDocument();
  });
});

describe("Mesh document title", () => {
  it("sets Mesh - Aerie while mounted and restores the previous title on unmount", async () => {
    document.title = "Aerie";
    stubFetch(() => jsonResponse(makeAloneOverview()));
    const { unmount } = render(<Mesh />);
    await screen.findByText("Wire map");
    expect(document.title).toBe("Mesh - Aerie");
    unmount();
    expect(document.title).toBe("Aerie");
  });

  it("keeps Mesh - Aerie after a StrictMode remount", async () => {
    document.title = "Aerie";
    stubFetch(() => jsonResponse(makeAloneOverview()));
    const { unmount } = render(
      <StrictMode>
        <Mesh />
      </StrictMode>,
    );
    await screen.findByText("Wire map");
    expect(document.title).toBe("Mesh - Aerie");
    unmount();
    expect(document.title).toBe("Aerie");
  });
});

describe("Mesh page alone and empty states", () => {
  it("shows the works-alone note, empty cameras and hides empty sections", async () => {
    stubFetch(() => jsonResponse(makeAloneOverview()));
    render(<Mesh />);

    await screen.findByText("Wire map");
    const summary = screen.getByLabelText("Summary");
    expect(within(summary).getByText("1")).toBeInTheDocument();
    expect(within(summary).getByText("device")).toBeInTheDocument();
    expect(within(summary).getByText("0 of 0")).toBeInTheDocument();
    expect(within(summary).getByText("to Memory only")).toBeInTheDocument();
    expect(within(summary).getAllByText("0 KB/s")).toHaveLength(2);

    const solo = nodeCard("solo");
    expect(within(solo).getByText("Linux")).toBeInTheDocument();
    expect(within(solo).getByText("this device")).toBeInTheDocument();
    // Alone (mesh:false), the page never shows the leader tag.
    expect(within(solo).queryByText("leader")).not.toBeInTheDocument();
    expect(within(solo).getByText("no motion detection")).toBeInTheDocument();
    expect(within(solo).getByText("Download (Aerie)")).toBeInTheDocument();
    expect(within(solo).getByText("Upload (Aerie)")).toBeInTheDocument();
    expect(within(solo).getByText("None")).toBeInTheDocument();
    expect(within(solo).getByText("0")).toBeInTheDocument();
    expect(within(solo).getByText("Running for")).toBeInTheDocument();
    expect(within(solo).getByText("30 seconds")).toBeInTheDocument();
    // No whole-machine CPU: the chart shows Aerie's own share instead.
    expect(within(solo).getByText("CPU (Aerie) 25%")).toBeInTheDocument();
    expect(within(solo).getByRole("img", { name: "Processor use" })).toBeInTheDocument();
    expect(within(solo).getByText("Down 0 KB/s")).toBeInTheDocument();
    expect(within(solo).getByText("Up 0 KB/s")).toBeInTheDocument();
    expect(within(solo).queryByText("Upload queue")).not.toBeInTheDocument();

    // Cameras stays, with its empty table; the other empty sections are hidden.
    const cams = cardByTitle("Cameras");
    expect(within(cams).getByRole("columnheader", { name: "Camera" })).toBeInTheDocument();
    expect(within(cams).getAllByText("No data").length).toBeGreaterThan(0);
    for (const title of ["Links", "Queues by camera", "Uploads in progress", "Upload log"]) {
      expect(screen.queryByRole("heading", { level: 2, name: title })).not.toBeInTheDocument();
    }

    // The map says nothing is kept and has no mesh link legend entry.
    expect(screen.getByText("Nothing is kept")).toBeInTheDocument();
    expect(screen.queryByText("Mesh link, with latency")).not.toBeInTheDocument();

    // The works-alone note carries the mesh configuration hint.
    expect(screen.getByText("This device works alone.")).toBeInTheDocument();
    const note = screen.getByText(/To share the cameras, run Aerie on another computer or Android phone/);
    expect(note.closest(".ant-alert")?.textContent).toContain("mesh: {enabled: true, secret: …}");
  });

  it("hides queue, upload and log sections when they have no rows, keeping links and cameras", async () => {
    const o: Overview = makeOverview();
    o.uploads = { cameras: [], in_progress: [], log: [] };
    o.nodes = o.nodes.map((n) => ({
      ...n,
      load: { ...n.load, buffers: {}, upload_queues: [], upload_active: [] },
    }));
    stubFetch(() => jsonResponse(o));
    render(<Mesh />);

    await screen.findByText("Wire map");
    expect(cardByTitle("Links")).toBeInTheDocument();
    expect(cardByTitle("Cameras")).toBeInTheDocument();
    for (const title of ["Queues by camera", "Uploads in progress", "Upload log"]) {
      expect(screen.queryByRole("heading", { level: 2, name: title })).not.toBeInTheDocument();
    }
  });
});

describe("Mesh page errors", () => {
  it("shows an error alert when the overview cannot be read", async () => {
    stubFetch(() => {
      throw new Error("the node is unreachable");
    });
    render(<Mesh />);

    expect(await screen.findByText("Aerie does not answer. Trying again…")).toBeInTheDocument();
    expect(screen.getByText("the node is unreachable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Mesh" })).toBeInTheDocument();
    expect(screen.queryByText("Wire map")).not.toBeInTheDocument();
  });

  it("keeps showing the last answer when a later refresh fails", async () => {
    let calls = 0;
    const fetchMock = stubFetch(() => {
      calls += 1;
      if (calls === 1) return jsonResponse(makeOverview());
      throw new Error("network down");
    });
    const user = userEvent.setup();
    render(<Mesh />);
    await screen.findByText("Wire map");

    await user.click(screen.getByRole("button", { name: "Refresh now" }));
    expect(await screen.findByText(/Showing the last answer received\./)).toBeInTheDocument();
    expect(screen.getByText("Aerie does not answer. Trying again…")).toBeInTheDocument();
    expect(screen.getByText("Wire map")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /S3 storage · aerie/ })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledWith("/api/aerie/overview", undefined);
  });
});
