import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import StatusBar from "./StatusBar";
import { browserNav } from "../api";
import { jsonResponse, stubFetch } from "../test/helpers";
import { makeBarOverview } from "../test/statusbar";

const overview = makeBarOverview();
const health = { status: "ok", node: "homeserver" };

function stubBar(overrides: { overview?: () => Response | Promise<Response>; health?: () => Response | Promise<Response> } = {}) {
  return stubFetch((url) => {
    if (url === "/api/aerie/overview") {
      return overrides.overview ? overrides.overview() : jsonResponse(overview);
    }
    if (url === "/api/health") {
      return overrides.health ? overrides.health() : jsonResponse(health);
    }
    throw new Error(`unexpected request ${url}`);
  });
}

function overviewCalls(fetchMock: ReturnType<typeof stubFetch>) {
  return fetchMock.mock.calls.filter(([u]) => u === "/api/aerie/overview").length;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function renderBar() {
  return render(
    <MemoryRouter>
      <StatusBar />
    </MemoryRouter>,
  );
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
}

beforeEach(() => {
  vi.useFakeTimers();
  setHidden(false);
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as { hidden?: boolean }).hidden;
});

describe("StatusBar", () => {
  it("renders the eight live items in order with exact text, titles and links", async () => {
    stubBar();
    renderBar();
    await flush();

    const bar = screen.getByRole("status");
    expect(bar).toHaveAttribute("id", "aerie-bar");
    expect(bar).toHaveAttribute("aria-live", "off");
    expect(bar).toHaveAttribute("aria-label", "System status");

    const links = within(bar).getAllByRole("link");
    expect(links).toHaveLength(8);
    const expected: [string, string, string][] = [
      ["Google Drive 110 GB of 5.5 TB ↑ 0 KB/s", "Recordings go to Google Drive. 748 recordings, 1 waiting to be sent", "/settings?tab=storage"],
      ["Mem 747 MB/5 GB", "Video held in memory: 747 MB of 5 GB", "/settings?tab=memory"],
      ["Disk 6 GB free", "System disk: 6 GB free of 200 GB", "/mesh"],
      ["Total ↓418 MB ↑326 MB", "Since Aerie started: 418 MB received from cameras, 326 MB sent to storage", "/mesh"],
      ["CPU 18%", "The whole machine uses 18% of its processor, Aerie 16.2%", "/mesh"],
      ["Net ↓ 0.6 ↑ 10.3 MB/s", "Network traffic of the whole machine", "/mesh"],
      ["Disk read 0 write 31 KB/s", "Disk traffic of the whole machine: read and written", "/mesh"],
      ["1 node", "Devices in the mesh", "/mesh"],
    ];
    links.forEach((link, i) => {
      const [text, title, href] = expected[i];
      expect(link).toHaveTextContent(text);
      expect(link).toHaveAttribute("title", title);
      expect(link).toHaveAttribute("aria-label", title);
      expect(link).toHaveAttribute("href", href);
      const svg = link.querySelector("svg");
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("width", "14");
      expect(svg).toHaveAttribute("height", "14");
    });
    // 6 GB of 200 GB is below 5%: only the disk item is red.
    expect(links[2]).toHaveClass("bad");
    expect(links[0]).not.toHaveClass("bad");
  });

  it("shows the green healthy indicator on the right", async () => {
    stubBar();
    renderBar();
    await flush();
    const healthEl = screen.getByLabelText("System is healthy");
    expect(healthEl).toHaveTextContent("System is healthy");
    expect(healthEl).toHaveClass("ok");
  });

  it("shows a warning indicator when health is not ok or storage is failing", async () => {
    const failing = makeBarOverview();
    failing.storage.error = "uploads failing";
    stubBar({ overview: () => jsonResponse(failing) });
    renderBar();
    await flush();
    expect(screen.getByLabelText("System needs attention")).toHaveTextContent("System needs attention");
    expect(screen.getByText("Google Drive: uploads failing")).toBeInTheDocument();
    expect(screen.getByText("Google Drive: uploads failing").closest("a")).toHaveClass("bad");
    expect(screen.getByText("Google Drive: uploads failing").closest("a")).toHaveAttribute("title", "uploads failing");
  });

  it("uses compact labels on a phone and switches back on resize", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    stubBar();
    renderBar();
    await flush();
    const bar = screen.getByRole("status");
    expect(bar).toHaveTextContent("Google Drive 2%");
    expect(bar).toHaveTextContent("747 MB/5 GB");
    expect(bar).toHaveTextContent("6 GB free");
    expect(bar).toHaveTextContent("Σ↓418 MB ↑326 MB");
    expect(bar).toHaveTextContent("18%");
    expect(bar).toHaveTextContent("↓0.6 ↑10.3 MB/s");
    expect(bar).toHaveTextContent("R0 W31 KB/s");
    expect(within(bar).getAllByRole("link")[7]).toHaveTextContent("1");
    expect(screen.getByLabelText("System is healthy")).toHaveTextContent("Healthy");

    await act(async () => {
      window.innerWidth = 1024;
      window.dispatchEvent(new Event("resize"));
    });
    expect(bar).toHaveTextContent("Google Drive 110 GB of 5.5 TB ↑ 0 KB/s");
    expect(bar).toHaveTextContent("1 node");
  });

  it("polls the overview every 2 s", async () => {
    const fetchMock = stubBar();
    renderBar();
    await flush();
    expect(overviewCalls(fetchMock)).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1999);
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(2);

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(3);
  });

  it("waits for the previous poll to settle before scheduling the next (serial, no overlap)", async () => {
    let resolve!: (r: Response) => void;
    const pending = new Promise<Response>((res) => {
      resolve = res;
    });
    let first = true;
    const fetchMock = stubBar({
      overview: () => {
        if (first) {
          first = false;
          return pending;
        }
        return jsonResponse(overview);
      },
    });
    renderBar();
    await flush();
    expect(overviewCalls(fetchMock)).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(1);

    await act(async () => {
      resolve(jsonResponse(overview));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByRole("status")).toHaveTextContent("Mem 747 MB/5 GB");

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(2);
  });

  it("pauses while the tab is hidden and refreshes at once when shown again", async () => {
    setHidden(true);
    const fetchMock = stubBar();
    renderBar();
    await flush();
    expect(overviewCalls(fetchMock)).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(0);

    setHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(1);
    expect(screen.getByRole("status")).toHaveTextContent("Google Drive 110 GB of 5.5 TB ↑ 0 KB/s");

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await flush();
    expect(overviewCalls(fetchMock)).toBe(2);
  });

  it("shows the red failure fallback, keeps trying every 2 s, and recovers", async () => {
    let fail = true;
    stubBar({
      overview: () => {
        if (fail) return jsonResponse({ message: "down" }, 500, "Internal Server Error");
        return jsonResponse(overview);
      },
    });
    renderBar();
    await flush();

    const bar = screen.getByRole("status");
    const fallback = within(bar).getAllByRole("link")[0];
    expect(fallback).toHaveTextContent("Aerie does not answer");
    expect(fallback).toHaveAttribute("title", "Trying again");
    expect(fallback).toHaveAttribute("aria-label", "Trying again");
    expect(fallback).toHaveClass("bad");
    expect(screen.getByLabelText("System needs attention")).toBeInTheDocument();

    fail = false;
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await flush();
    expect(within(bar).getAllByRole("link")[0]).toHaveTextContent("Google Drive 110 GB of 5.5 TB ↑ 0 KB/s");
    expect(within(bar).getAllByRole("link")).toHaveLength(8);
    expect(screen.getByLabelText("System is healthy")).toBeInTheDocument();
  });

  it("keeps stale values and replaces only storage while the node does not answer", async () => {
    let fail = false;
    stubBar({
      overview: () => {
        if (fail) return jsonResponse({ message: "down" }, 500, "Internal Server Error");
        return jsonResponse(overview);
      },
    });
    renderBar();
    await flush();
    expect(screen.getByRole("status")).toHaveTextContent("Mem 747 MB/5 GB");

    fail = true;
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await flush();
    const bar = screen.getByRole("status");
    const links = within(bar).getAllByRole("link");
    expect(links[0]).toHaveTextContent("Aerie does not answer");
    expect(links[1]).toHaveTextContent("Mem 747 MB/5 GB");
    expect(links).toHaveLength(8);
  });

  it("sends a 401 to the single login redirect and shows the failure fallback", async () => {
    const go = vi.spyOn(browserNav, "go").mockImplementation(() => {});
    stubBar({ overview: () => jsonResponse({ message: "unauthorized" }, 401, "Unauthorized") });
    renderBar();
    await flush();
    expect(go).toHaveBeenCalledTimes(1);
    expect(String(go.mock.calls[0][0])).toMatch(/^\/login\?next=/);
    expect(screen.getByRole("status")).toHaveTextContent("Aerie does not answer");
  });

  it("renders an empty bar before the first answer and when fields are absent", async () => {
    stubBar({
      overview: () =>
        jsonResponse(
          makeBarOverview({
            mesh: false,
            nodes: [{ id: "solo", self: true, up: 1, seen: 0, weight: 1, load: null }],
          }),
        ),
    });
    renderBar();
    // Before the first answer there are no hard-coded placeholder values.
    expect(within(screen.getByRole("status")).queryAllByRole("link")).toHaveLength(0);
    await flush();
    const links = within(screen.getByRole("status")).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "Google Drive 110 GB of 5.5 TB ↑ 0 KB/s",
      "Total ↓0 MB ↑0 MB",
      "Net ↓ 0 ↑ 0 KB/s",
    ]);
  });
});
