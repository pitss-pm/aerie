import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HashRouter, Link, MemoryRouter, Route, Routes } from "react-router-dom";
import Events from "./Events";
import type { Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { dateOf, playbackLink } from "./events/format";

// jsdom follows href-less <a> elements as if they were links; Ant Design's
// pagination renders its page buttons as <a role="button">.
window.addEventListener(
  "click",
  (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a[role="button"]')) e.preventDefault();
  },
  true,
);

type EventItem = Event & Record<string, unknown>;

const person: EventItem = {
  id: "ev-1",
  camera: "front",
  label: "person",
  sub_label: null,
  start_time: 1_700_000_000,
  end_time: 1_700_000_010,
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: [],
  entered_zones: [],
  has_clip: true,
  has_snapshot: true,
};

const car: EventItem = {
  ...person,
  id: "ev-2",
  camera: "garage",
  label: "car",
  start_time: 1_700_000_100,
  end_time: null,
  score: 0.7,
  top_score: 0.75,
};

type ConfigShape = {
  cameras?: Record<string, { zones?: Record<string, unknown> } | null>;
  camera_groups?: Record<string, { cameras?: string[]; order?: number }>;
  ui?: Record<string, string>;
};

type MockOptions = {
  events: EventItem[];
  extraEvents?: Record<string, EventItem>;
  config?: ConfigShape;
  failFirst?: boolean;
  deleteFails?: boolean;
  cameras?: { name: string; running_here: boolean }[];
  labels?: string[];
  subLabels?: string[];
  faces?: { id: string; name: string; known: boolean; [key: string]: unknown }[];
};

// mockServer answers the Events page's API like the Go node: server-side
// filters, sorting, offset/limit and X-Total-Count, plus config/options.
function mockServer(options: MockOptions) {
  let list = [...options.events];
  const config: ConfigShape = options.config ?? {};
  const listUrls: string[] = [];
  const detailUrls: string[] = [];
  const deleteUrls: string[] = [];
  let listCalls = 0;

  const fetchMock = stubFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (url === "/api/config") return jsonResponse(config);
    if (url === "/api/cameras") {
      return jsonResponse(options.cameras ?? [{ name: "front", running_here: true }, { name: "garage", running_here: true }]);
    }
    if (url === "/api/labels") return jsonResponse(options.labels ?? ["person", "car"]);
    if (url === "/api/sub_labels") return jsonResponse(options.subLabels ?? []);
    if (url === "/api/aerie/faces") return jsonResponse({ people: options.faces ?? [] });
    if (url.startsWith("/api/events/summary")) return jsonResponse([]);
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
    if (/^\/api\/events\/[^/?]+$/.test(url)) {
      const id = decodeURIComponent(url.split("/").pop() ?? "");
      if (method === "DELETE") {
        deleteUrls.push(url);
        if (options.deleteFails) {
          return jsonResponse({ message: "cannot delete event" }, 500, "Internal Server Error");
        }
        list = list.filter((e) => e.id !== id);
        return jsonResponse({ success: true, message: `Event ${id} deleted` });
      }
      detailUrls.push(url);
      const found = list.find((e) => e.id === id) ?? options.extraEvents?.[id];
      if (!found) return jsonResponse({ message: "Event not found." }, 404, "Not Found");
      return jsonResponse(found);
    }
    if (/^\/api\/events(\?.*)?$/.test(url)) {
      listUrls.push(url);
      if (options.failFirst && listCalls === 0) {
        listCalls++;
        return jsonResponse({ message: "events are down" }, 500, "Internal Server Error");
      }
      listCalls++;
      const p = new URL(url, "http://localhost").searchParams;
      const split = (v: string | null) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);
      const cameras = split(p.get("cameras") ?? p.get("camera"));
      for (const g of split(p.get("groups") ?? p.get("group"))) {
        cameras.push(...(config.camera_groups?.[g]?.cameras ?? []));
      }
      const labels = split(p.get("labels") ?? p.get("label"));
      const zones = split(p.get("zones") ?? p.get("zone"));
      const subLabels = split(p.get("sub_labels") ?? p.get("sub_label") ?? p.get("subLabels"));
      const after = Number(p.get("after") ?? 0);
      const before = Number(p.get("before") ?? 0);
      const minScore = p.get("min_score") === null ? undefined : Number(p.get("min_score"));
      const maxScore = p.get("max_score") === null ? undefined : Number(p.get("max_score"));
      const flag = (name: string): boolean | undefined => {
        const v = p.get(name);
        if (v === null) return undefined;
        if (["1", "true", "yes"].includes(v.toLowerCase())) return true;
        if (["0", "false", "no"].includes(v.toLowerCase())) return false;
        return undefined;
      };
      const hasClip = flag("has_clip");
      const hasSnapshot = flag("has_snapshot");
      const face = p.get("face");
      let out = list.filter(
        (e) =>
          (cameras.length === 0 || cameras.includes(e.camera)) &&
          (labels.length === 0 || labels.includes(e.label)) &&
          (zones.length === 0 || zones.some((z) => e.entered_zones.includes(z))) &&
          (subLabels.length === 0 || (!!e.sub_label && subLabels.includes(e.sub_label))) &&
          (face === null || (e.faces ?? []).some((f) => f.person_id === face)) &&
          (!(after > 0) || e.start_time >= after) &&
          (!(before > 0) || e.start_time <= before) &&
          (minScore === undefined || e.top_score >= minScore) &&
          (maxScore === undefined || e.top_score <= maxScore) &&
          (hasClip === undefined || e.has_clip === hasClip) &&
          (hasSnapshot === undefined || e.has_snapshot === hasSnapshot),
      );
      const [field, orderRaw] = (p.get("sort") ?? "time:desc").split(":");
      const order = orderRaw === "asc" ? 1 : -1;
      const primary = (a: EventItem, b: EventItem): number => {
        if (field === "score") return a.top_score - b.top_score;
        if (field === "camera") return a.camera.localeCompare(b.camera);
        if (field === "label") return a.label.localeCompare(b.label) || (a.sub_label ?? "").localeCompare(b.sub_label ?? "");
        return a.start_time - b.start_time;
      };
      out = [...out].sort((a, b) => {
        const pr = primary(a, b);
        return pr !== 0 ? pr * order : b.start_time - a.start_time;
      });
      const total = out.length;
      const offset = Math.max(0, Number(p.get("offset") ?? 0) || 0);
      const limit = Math.max(1, Number(p.get("limit") ?? 100) || 100);
      return jsonResponse(out.slice(offset, offset + limit), 200, "OK", { "X-Total-Count": String(total) });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });

  return {
    fetchMock,
    listUrls,
    detailUrls,
    deleteUrls,
    config,
    addEvent(e: EventItem) {
      list.push(e);
    },
    setEvents(next: EventItem[]) {
      list = [...next];
    },
  };
}

function setHash(hash: string) {
  window.history.replaceState(null, "", "/" + hash);
}

function rows(): string[] {
  return [...document.querySelectorAll(".ant-table-tbody tr.ant-table-row")].map((tr) => tr.textContent ?? "");
}

function drawerEl(): HTMLElement | null {
  return document.querySelector(".ant-drawer-open");
}

function cellValue(label: string): string {
  const labelEl = [...document.querySelectorAll(".ant-drawer .ant-descriptions-item-label")].find(
    (el) => el.textContent === label,
  );
  if (!labelEl) throw new Error(`no description row ${label}`);
  return labelEl.nextElementSibling?.textContent ?? "";
}

function stubMobileMatchMedia() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 767px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function renderEvents() {
  return render(
    <MemoryRouter>
      <Events />
    </MemoryRouter>,
  );
}

async function confirmPopconfirm(user: ReturnType<typeof userEvent.setup>) {
  const pop = await waitFor(() => {
    const el = document.querySelector(".ant-popconfirm");
    expect(el).not.toBeNull();
    return el as HTMLElement;
  });
  await user.click(within(pop).getByRole("button", { name: "Delete" }));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Events", () => {
  it("shows the table rows of the events answer", async () => {
    mockServer({ events: [person, car] });
    renderEvents();

    expect(await screen.findByText("front")).toBeInTheDocument();
    expect(screen.getByText("garage")).toBeInTheDocument();
    expect(screen.getByText("person")).toBeInTheDocument();
    expect(screen.getByText("car")).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
    // An event with an end is ended; one without is still going.
    expect(screen.getByText("ended")).toBeInTheDocument();
    expect(screen.getByText("going")).toBeInTheDocument();
    expect(screen.getByText("2 events", { exact: true })).toBeInTheDocument();
  });

  it("resets filters when an in-app Link navigates to the clean /events route", async () => {
    mockServer({ events: [person, car] });
    window.history.replaceState(null, "", "/aerie/#/events?cameras=front&labels=person");
    render(
      <HashRouter>
        <Routes>
          <Route path="/events" element={<Events />} />
        </Routes>
        <Link to="/events">Events</Link>
      </HashRouter>,
    );

    expect(await screen.findByText("Camera: front")).toBeInTheDocument();
    expect(screen.getByText("Label: person")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "Events" }));
    await waitFor(() => expect(window.location.hash).toBe("#/events"));
    await waitFor(() => expect(screen.queryByText("Camera: front")).not.toBeInTheDocument());
    expect(screen.queryByText("Label: person")).not.toBeInTheDocument();
  });

  it("sets Events - Aerie while mounted and restores the previous title on unmount", async () => {
    mockServer({ events: [person] });
    document.title = "Aerie";
    const view = renderEvents();
    expect(document.title).toBe("Events - Aerie");
    await screen.findByText("front");
    view.unmount();
    expect(document.title).toBe("Aerie");
  });

  it("shows a meaningful unfiltered empty state with settings and live links", async () => {
    mockServer({ events: [] });
    renderEvents();

    expect(await screen.findByText("No events have been recorded yet")).toBeInTheDocument();
    expect(
      screen.getByText(/Events appear here when a camera records motion or a tracked object/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Settings/ })).toHaveAttribute("href", "#/settings");
    expect(screen.getByRole("link", { name: /Open Live/ })).toHaveAttribute("href", "#/");
    expect(screen.queryByText("No data")).not.toBeInTheDocument();
    expect(screen.queryByText("No events.")).not.toBeInTheDocument();
  }, 30000);

  it("deletes a row only after the styled confirmation; Cancel keeps the event", async () => {
    const server = mockServer({ events: [person, car] });
    const confirmSpy = vi.spyOn(window, "confirm");
    const user = userEvent.setup();
    renderEvents();

    const row = (await screen.findByText("person")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Delete" }));
    const pop = await waitFor(() => {
      const el = document.querySelector(".ant-popconfirm");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(pop).toHaveTextContent("Delete this event?");
    expect(pop).toHaveTextContent("Its recordings stay.");

    // Cancel leaves the row alone.
    await user.click(within(pop).getByRole("button", { name: "Cancel" }));
    expect(server.deleteUrls).toHaveLength(0);
    expect(screen.getByText("person")).toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Delete" }));
    await confirmPopconfirm(user);
    await waitFor(() => expect(server.deleteUrls).toEqual(["/api/events/ev-1"]));
    await waitFor(() => expect(screen.queryByText("person")).not.toBeInTheDocument());
    expect(screen.getByText("car")).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("applies filters from the address bar, lets the server filter and sort, then clears", async () => {
    const adult = { ...person, sub_label: "adult" };
    const low = { ...person, id: "ev-3", sub_label: "adult", start_time: 1_700_000_050, top_score: 0.85 };
    const child = { ...person, id: "ev-4", sub_label: "child", start_time: 1_700_000_070, top_score: 0.88 };
    const all = [adult, car, low, child];
    const server = mockServer({ events: all });
    setHash(
      "#/events?cameras=front&labels=person&sub_label=adult&after=1700000000&before=1700000100&min_score=0.8&sort=score:asc&size=10",
    );
    const user = userEvent.setup();
    renderEvents();

    // The chips show every filter that is on.
    expect(await screen.findByText("2 events", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("Camera: front")).toBeInTheDocument();
    expect(screen.getByText("Label: person")).toBeInTheDocument();
    expect(screen.getByText("Sub-label: adult")).toBeInTheDocument();
    expect(screen.getByText("Score ≥ 80%")).toBeInTheDocument();
    expect(screen.getByText(/^From /)).toBeInTheDocument();
    expect(screen.getByText(/^Until /)).toBeInTheDocument();
    expect(server.listUrls).toContain(
      "/api/events?cameras=front&labels=person&sub_labels=adult&after=1700000000&before=1700000100&min_score=0.8&sort=score:asc&limit=10",
    );

    // Lowest score first; the car and the child are filtered by the server.
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain("85%");
    expect(rows()[1]).toContain("92%");
    expect(screen.queryByText("car")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Clear filters/ }));
    await waitFor(() => expect(server.listUrls).toContain("/api/events?sort=score:asc&limit=10"));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(screen.queryByText("Camera: front")).not.toBeInTheDocument();
    expect(screen.getByText("4 events")).toBeInTheDocument();
    // Sort and page size are kept after clearing.
    expect(window.location.hash).toBe("#/events?sort=score:asc&size=10");
  });

  it("removes a single filter chip", async () => {
    setHash("#/events?cameras=front&labels=person");
    const server = mockServer({ events: [person, { ...car, label: "person", id: "ev-5", camera: "garage" }] });
    const user = userEvent.setup();
    renderEvents();

    expect(await screen.findByText("Camera: front")).toBeInTheDocument();
    expect(screen.getByText("1 event", { exact: true })).toBeInTheDocument();
    await user.click(screen.getByLabelText("Remove Camera: front"));
    await waitFor(() => expect(server.listUrls).toContain("/api/events?labels=person&limit=20"));
    await waitFor(() => expect(screen.getByText("2 events", { exact: true })).toBeInTheDocument());
    expect(screen.queryByText("Camera: front")).not.toBeInTheDocument();
    expect(screen.getByText("Label: person")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/events?labels=person");
  });

  it("pushes filter changes to history so Back restores the previous filters", async () => {
    setHash("#/events?cameras=front&labels=person");
    mockServer({ events: [person, { ...car, label: "person" }] });
    const user = userEvent.setup();
    renderEvents();
    expect(await screen.findByText("Camera: front")).toBeInTheDocument();
    expect(screen.getByText("1 event", { exact: true })).toBeInTheDocument();

    await user.click(screen.getByLabelText("Remove Camera: front"));
    await waitFor(() => expect(window.location.hash).toBe("#/events?labels=person"));

    window.history.back();
    await waitFor(() => expect(window.location.hash).toBe("#/events?cameras=front&labels=person"));
    expect(await screen.findByText("Camera: front")).toBeInTheDocument();
    expect(screen.getByText("1 event", { exact: true })).toBeInTheDocument();
  });

  it("follows a hash change from navigation and keeps unknown parameters", async () => {
    setHash("#/events?cameras=front&foo=bar");
    const server = mockServer({ events: [person, car] });
    renderEvents();
    expect(await screen.findByText("Camera: front")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/events?cameras=front&foo=bar"));
    expect(server.listUrls[0]).toBe("/api/events?cameras=front&limit=20");

    window.history.replaceState(null, "", "/#/events?labels=car&foo=bar");
    window.dispatchEvent(new Event("hashchange"));
    await waitFor(() => expect(server.listUrls).toContain("/api/events?labels=car&limit=20"));
    expect(await screen.findByText("Label: car")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByText("garage")).toBeInTheDocument();
  });

  it("pages through every server page, sorts globally from the header and clamps the page after a delete", async () => {
    const many: EventItem[] = Array.from({ length: 45 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      camera: i % 2 === 0 ? "front" : "garage",
      label: i % 3 === 0 ? "person" : "car",
      start_time: 1_700_000_000 + i * 10,
      top_score: i / 50,
    }));
    const server = mockServer({ events: many });
    setHash("#/events?size=10");
    const user = userEvent.setup();
    renderEvents();

    expect(await screen.findByText("45 events", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("1–10 of 45 events")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(server.listUrls[0]).toBe("/api/events?limit=10");

    // Page 5 reaches the oldest event through the server.
    await user.click(screen.getByRole("button", { name: "Page 5" }));
    await waitFor(() => expect(server.listUrls).toContain("/api/events?offset=40&limit=10"));
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(screen.getByText("41–45 of 45 events")).toBeInTheDocument();
    expect(rows()[4]).toContain("0%");
    expect(window.location.hash).toBe("#/events?page=5&size=10");

    // Sorting by score asks the server for the globally highest and resets page.
    const head = document.querySelector(".ant-table-thead") as HTMLElement;
    await user.click(within(head).getByText("Score"));
    await waitFor(() => expect(server.listUrls).toContain("/api/events?sort=score:desc&limit=10"));
    await waitFor(() => expect(rows()[0]).toContain("88%"));
    expect(window.location.hash).toBe("#/events?sort=score:desc&size=10");

    await user.click(within(head).getByText("Score"));
    await waitFor(() => expect(rows()[0]).toContain("0%"));
    expect(window.location.hash).toBe("#/events?sort=score:asc&size=10");

    // Delete the last remaining row on the last page of 21 events: the page
    // parameter is dropped so the URL stays valid.
    const page2 = Array.from({ length: 21 }, (_, i) => ({
      ...person,
      id: `p-${i}`,
      start_time: 1_700_000_000 + i,
    }));
    const server2 = mockServer({ events: page2 });
    window.history.replaceState(null, "", "/#/events?page=2");
    cleanup();
    renderEvents();
    await waitFor(() => expect(screen.getByText("21–21 of 21 events")).toBeInTheDocument());
    expect(server2.listUrls).toContain("/api/events?offset=20&limit=20");
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toContain("person");
    const lastUser = userEvent.setup();
    const deleteBtn = within(document.querySelector(".ant-table-tbody tr.ant-table-row") as HTMLElement).getByRole(
      "button",
      { name: "Delete" },
    );
    await lastUser.click(deleteBtn);
    await confirmPopconfirm(lastUser);
    await waitFor(() => expect(window.location.hash).toBe("#/events"));
    await waitFor(() => expect(screen.getByText("20 events", { exact: true })).toBeInTheDocument());
    await waitFor(() => expect(rows()).toHaveLength(20));
    expect(server2.listUrls).toContain("/api/events?offset=20&limit=20");
    expect(server2.listUrls.filter((u) => !u.includes("limit=100")).at(-1)).toBe("/api/events?limit=20");
  });

  it("sends score, sub-label, clip/snapshot filters and sorts to the server so older events are reachable", async () => {
    const many: EventItem[] = Array.from({ length: 150 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      label: i === 120 ? "person" : "car",
      sub_label: i === 120 ? "vip" : null,
      start_time: 1_700_000_000 + i,
      top_score: i === 120 ? 0.97 : 0.2 + (i % 10) / 100,
      has_clip: i === 120,
      has_snapshot: i !== 120,
    }));
    const server = mockServer({ events: many });
    setHash("#/events?min_score=0.9&sort=score:desc");
    renderEvents();

    expect(await screen.findByText("Score ≥ 90%")).toBeInTheDocument();
    expect(await screen.findByText("1 event", { exact: true })).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toContain("97%");
    expect(rows()[0]).toContain("vip");
    expect(server.listUrls).toContain("/api/events?min_score=0.9&sort=score:desc&limit=20");

    // Sub-label, max score and media flags also go to the server.
    cleanup();
    window.history.replaceState(
      null,
      "",
      "/#/events?sub_label=vip&max_score=0.98&has_clip=1&has_snapshot=0",
    );
    renderEvents();
    expect(await screen.findByText("Sub-label: vip")).toBeInTheDocument();
    expect(screen.getByText("Score ≤ 98%")).toBeInTheDocument();
    expect(screen.getByText("Has clip: Yes")).toBeInTheDocument();
    expect(screen.getByText("Has snapshot: No")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(server.listUrls.filter((u) => !u.includes("limit=100")).at(-1)).toBe(
      "/api/events?sub_labels=vip&max_score=0.98&has_clip=1&has_snapshot=0&limit=20",
    );
    expect(rows()[0]).toContain("97%");
  });

  it("opens the event drawer from a row, keeps it in the URL, steps prev/next and deletes", async () => {
    const adult: EventItem = {
      ...person,
      sub_label: "adult",
      zones: ["porch"],
      entered_zones: ["porch", "driveway"],
      box: [10, 20, 110, 140],
    };
    const delivery: EventItem = { ...car, sub_label: "delivery", has_snapshot: true };
    const server = mockServer({ events: [adult, delivery] });
    const user = userEvent.setup();
    renderEvents();

    const row = (await screen.findByText("person")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "View" }));
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    const drawer = drawerEl()!;

    expect(window.location.hash).toBe("#/events?event=ev-1");
    expect(within(drawer).getByText("2 / 2")).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Next event" })).toBeDisabled();
    expect(within(drawer).getByAltText("Snapshot of person on front")).toHaveAttribute(
      "src",
      "/api/events/ev-1/snapshot.jpg",
    );
    // The clip falls back to the download stream when MSE is unavailable
    // (jsdom); the drawer test covers the seekable VOD playlist itself.
    await waitFor(() => {
      const fallback = drawer.querySelector('video[data-clip-player="fallback"]');
      expect(fallback).not.toBeNull();
      expect(fallback).toHaveAttribute("src", "/api/events/ev-1/clip.mp4");
    });
    expect(within(drawer).getByRole("link", { name: /Download snapshot/ })).toHaveAttribute(
      "href",
      "/api/events/ev-1/snapshot.jpg",
    );
    expect(within(drawer).getByRole("link", { name: /Download clip/ })).toHaveAttribute(
      "href",
      "/api/events/ev-1/clip.mp4",
    );
    expect(cellValue("Camera")).toBe("front");
    expect(cellValue("Sub-label")).toBe("adult");
    expect(cellValue("Top score")).toBe("92%");
    expect(cellValue("Score")).toBe("80%");
    expect(cellValue("Duration")).toBe("10s");
    expect(cellValue("Zones entered")).toContain("porch");
    expect(cellValue("Zones entered")).toContain("driveway");
    expect(cellValue("Box")).toContain("10, 20, 110, 140");
    expect(cellValue("Clip")).toBe("kept");
    expect(cellValue("Snapshot")).toBe("kept");

    // Copy link copies the current event URL; Open in Playback carries the
    // camera, day and the event start.
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await user.click(within(drawer).getByRole("button", { name: /Copy link/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(window.location.href));
    const playback = within(drawer).getByRole("link", { name: /Open in Playback/ });
    expect(playback.getAttribute("href")).toMatch(/^#\/playback\?camera=front&day=\d{4}-\d{2}-\d{2}&at=1699999996$/);

    // Previous goes to the newer car; the arrow keys walk back.
    await user.click(within(drawer).getByRole("button", { name: "Previous event" }));
    await waitFor(() => expect(window.location.hash).toBe("#/events?event=ev-2"));
    await waitFor(() => expect(within(drawerEl()!).getByText("1 / 2")).toBeInTheDocument());
    expect(cellValue("Camera")).toBe("garage");
    expect(cellValue("Sub-label")).toBe("delivery");
    expect(within(drawerEl()!).getByRole("button", { name: "Previous event" })).toBeDisabled();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(window.location.hash).toBe("#/events?event=ev-1"));
    await waitFor(() => expect(cellValue("Camera")).toBe("front"));

    // Delete asks for confirmation in the styled popconfirm, not window.confirm.
    const confirmSpy = vi.spyOn(window, "confirm");
    await user.click(within(drawerEl()!).getByRole("button", { name: /Delete event/ }));
    expect(await screen.findByText("Delete this event?")).toBeInTheDocument();
    expect(screen.getByText("Its recordings stay.")).toBeInTheDocument();
    const pop = document.querySelector(".ant-popconfirm") as HTMLElement;
    await user.click(within(pop).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(server.deleteUrls).toEqual(["/api/events/ev-1"]));
    await waitFor(() => expect(drawerEl()).toBeNull());
    await waitFor(() => expect(screen.queryByText("person")).not.toBeInTheDocument());
    expect(window.location.hash).toBe("#/events");
    expect(server.listUrls.filter((u) => u.endsWith("limit=20"))).toHaveLength(2);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("shows a delete failure in the drawer and keeps the event", async () => {
    const server = mockServer({ events: [person], deleteFails: true });
    const user = userEvent.setup();
    renderEvents();

    const row = (await screen.findByText("person")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "View" }));
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    await user.click(within(drawerEl()!).getByRole("button", { name: /Delete event/ }));
    await confirmPopconfirm(user);

    expect(await screen.findByText("The event could not be deleted")).toBeInTheDocument();
    expect(screen.getByText("cannot delete event")).toBeInTheDocument();
    expect(drawerEl()).not.toBeNull();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("person");
    expect(server.deleteUrls).toHaveLength(1);
  });

  it("shows a row delete failure without removing the event", async () => {
    mockServer({ events: [person, car], deleteFails: true });
    const user = userEvent.setup();
    renderEvents();

    const row = (await screen.findByText("person")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Delete" }));
    await confirmPopconfirm(user);
    expect(await screen.findByText("The event could not be deleted")).toBeInTheDocument();
    expect(screen.getByText("cannot delete event")).toBeInTheDocument();
    expect(screen.getByText("person")).toBeInTheDocument();
  });

  it("shows an error state and recovers with Try again", async () => {
    mockServer({ events: [person], failFirst: true });
    const user = userEvent.setup();
    renderEvents();

    expect(await screen.findByText("The events cannot be read")).toBeInTheDocument();
    expect(screen.getByText("events are down")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("front")).toBeInTheDocument();
    expect(screen.queryByText("The events cannot be read")).not.toBeInTheDocument();
  });

  it("shows an empty filtered state and clears all filters", async () => {
    const server = mockServer({ events: [car] });
    setHash("#/events?cameras=front&labels=dog");
    const user = userEvent.setup();
    renderEvents();

    expect(await screen.findByText("No events match the filters.")).toBeInTheDocument();
    expect(screen.getByText("0 events")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear all filters" }));
    await waitFor(() => expect(server.listUrls).toContain("/api/events?limit=20"));
    expect(await screen.findByText("garage")).toBeInTheDocument();
    expect(screen.queryByText("No events match the filters.")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#/events");
  });

  it("fetches a linked event that is not in the list, and reports a missing one", async () => {
    setHash("#/events?event=ev-9");
    const dog: EventItem = {
      ...person,
      id: "ev-9",
      camera: "side",
      label: "dog",
      sub_label: "puppy",
      end_time: null,
      has_clip: false,
      has_snapshot: false,
    };
    const server = mockServer({ events: [person], extraEvents: { "ev-9": dog } });
    renderEvents();

    await waitFor(() => expect(drawerEl()).not.toBeNull());
    await waitFor(() => expect(cellValue("Camera")).toBe("side"));
    const drawer = drawerEl()!;
    expect(within(drawer).getAllByText("dog").length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText("puppy").length).toBeGreaterThan(0);
    expect(cellValue("State")).toBe("Ongoing");
    expect(within(drawer).getByText("No clip was kept for this event.")).toBeInTheDocument();
    expect(within(drawer).getByText("No snapshot was kept for this event.")).toBeInTheDocument();
    expect(server.detailUrls).toEqual(["/api/events/ev-9"]);

    cleanup();
    setHash("#/events?event=ev-404");
    renderEvents();
    expect(await screen.findByText("The event cannot be read")).toBeInTheDocument();
    const user = userEvent.setup();
    const close = screen.getAllByRole("button", { name: "Close" }).find((b) => b.textContent === "Close")!;
    await user.click(close);
    await waitFor(() => expect(drawerEl()).toBeNull());
    expect(window.location.hash).toBe("#/events");
  });

  it("opens event query aliases and resolves camera groups from deep links", async () => {
    setHash("#/events?event_id=ev-1");
    mockServer({ events: [person, car] });
    renderEvents();
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    expect(window.location.hash).toBe("#/events?event=ev-1");
    cleanup();

    window.history.replaceState(null, "", "/#/events?id=ev-2");
    renderEvents();
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    expect(within(drawerEl()!).getAllByText("garage").length).toBeGreaterThan(0);
    expect(window.location.hash).toBe("#/events?event=ev-2");
    cleanup();

    // A ?group= deep link resolves through the configured camera
    // groups on the API and shows its chip immediately.
    window.history.replaceState(null, "", "/#/events?group=outside");
    const grouped = mockServer({
      events: [person, car],
      config: { camera_groups: { outside: { cameras: ["front"], order: 1 } } },
    });
    renderEvents();
    expect(await screen.findByText("Group: outside")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toContain("front");
    expect(grouped.listUrls[0]).toBe("/api/events?groups=outside&limit=20");
    expect(screen.getByText("1 event", { exact: true })).toBeInTheDocument();
  });

  it("loads options on first open and eagerly for deep-linked filters, including groups and sub-labels", async () => {
    setHash("#/events?cameras=garage&labels=person");
    const server = mockServer({
      events: [person, { ...car, label: "person" }],
      subLabels: ["adult"],
      config: {
        cameras: { front: { zones: { porch: {} } }, garage: { zones: { driveway: {} } } },
        camera_groups: { outside: { cameras: ["front", "garage"], order: 1 } },
      },
    });
    const user = userEvent.setup();
    renderEvents();

    // Deep-linked chips render immediately; the options are prefetched.
    expect(screen.getByText("Camera: garage")).toBeInTheDocument();
    expect(screen.getByText("Label: person")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toContain("garage");
    await waitFor(() => expect(server.fetchMock).toHaveBeenCalledWith("/api/sub_labels", undefined));
    expect(server.fetchMock).toHaveBeenCalledWith("/api/cameras", undefined);
    expect(server.fetchMock).toHaveBeenCalledWith("/api/labels", undefined);

    // The camera select offers the configured group.
    await user.click(screen.getByRole("combobox", { name: "Filter by camera" }));
    expect(
      await screen.findByText("Group: outside", { selector: ".ant-select-item-option-content" }),
    ).toBeInTheDocument();

    // Sub-labels come from /api/sub_labels even when no loaded event has one.
    await user.click(screen.getByRole("combobox", { name: "Filter by sub-label" }));
    const adult = await screen.findByText("adult", {
      selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
    });
    await user.click(adult);
    await waitFor(() => expect(screen.getByText("Sub-label: adult")).toBeInTheDocument());
  });

  it("switches between table, grid and summary views, changes columns and persists the preference", async () => {
    const events = [person, { ...car, id: "ev-3", label: "person" }, car];
    mockServer({ events });
    const user = userEvent.setup();
    renderEvents();
    expect(await screen.findByText("3 events", { exact: true })).toBeInTheDocument();

    await user.click(screen.getByText("Grid", { selector: ".ant-segmented-item-label" }));
    expect(await screen.findByTestId("events-grid")).toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid="event-grid-card"]')).toHaveLength(3);
    expect(screen.getByText("Grid", { selector: ".ant-segmented-item-label" }).closest("label")).toHaveClass(
      "ant-segmented-item-selected",
    );
    expect(localStorage.getItem("aerie-events-view")).toBe("grid");
    expect(window.location.hash).toBe("#/events?view=grid");

    const columns = screen.getByLabelText("Grid columns");
    fireEvent.change(columns, { target: { value: "3" } });
    fireEvent.blur(columns);
    await waitFor(() => expect(localStorage.getItem("aerie-events-columns")).toBe("3"));
    await waitFor(() => expect(window.location.hash).toBe("#/events?view=grid&columns=3"));
    expect(document.querySelector('[data-grid-column="3"]')).not.toBeNull();

    await user.click(screen.getByText("Summary", { selector: ".ant-segmented-item-label" }));
    expect(await screen.findByTestId("events-summary-view")).toBeInTheDocument();
    expect(screen.getByTestId("summary-group-person")).toHaveTextContent("2 on this page");
    expect(screen.getByTestId("summary-group-car")).toHaveTextContent("1 on this page");
    expect(localStorage.getItem("aerie-events-view")).toBe("summary");

    // "View all" on a label filters the table to that label.
    await user.click(screen.getByRole("button", { name: "View all person events" }));
    await waitFor(() => expect(window.location.hash).toBe("#/events?labels=person&columns=3"));
    // Back to the table with only the two person events.
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it("restores the persisted view and columns when the URL does not name them", async () => {
    localStorage.setItem("aerie-events-view", "grid");
    localStorage.setItem("aerie-events-columns", "6");
    mockServer({ events: [person, car] });
    renderEvents();
    expect(await screen.findByTestId("events-grid")).toBeInTheDocument();
    expect(document.querySelector('[data-testid="events-grid"]')).toHaveAttribute("data-columns", "6");
    expect(document.querySelector('[data-grid-column="6"]')).not.toBeNull();
  });

  it("tells the user about new events that arrive on refresh and lets them jump to them", async () => {
    const server = mockServer({ events: [person] });
    renderEvents();
    expect(await screen.findByText("1 event", { exact: true })).toBeInTheDocument();
    expect(screen.queryByTestId("new-events-pill")).not.toBeInTheDocument();

    // While live, focusing the tab refreshes; a newer event appears at the top.
    const newer: EventItem = { ...person, id: "ev-new", start_time: person.start_time + 300, label: "car" };
    server.setEvents([person, newer]);
    fireEvent(window, new Event("focus"));
    const pill = await screen.findByTestId("new-events-pill");
    expect(pill).toHaveTextContent("1 new event");
    expect(await screen.findByText("2 events", { exact: true })).toBeInTheDocument();
    expect(rows()[0]).toContain("car");

    await userEvent.setup().click(pill);
    await waitFor(() => expect(screen.queryByTestId("new-events-pill")).not.toBeInTheDocument());
  });

  it("navigates rows with the keyboard, opens with Enter, scrolls pages and restores focus on close", async () => {
    mockServer({ events: [person, car, { ...person, id: "ev-3", camera: "back", label: "dog", start_time: 1_699_999_000 }] });
    const scrollBy = vi.fn();
    vi.stubGlobal("scrollBy", scrollBy);
    const user = userEvent.setup();
    renderEvents();
    await screen.findByText("3 events", { exact: true });
    const listRows = [...document.querySelectorAll<HTMLElement>(".ant-table-tbody tr.ant-table-row")];
    expect(listRows).toHaveLength(3);
    // Newest first: car, person, dog.
    expect(listRows[0]).toHaveAttribute("data-event-id", "ev-2");

    listRows[0].focus();
    fireEvent.keyDown(listRows[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(listRows[1]);
    fireEvent.keyDown(listRows[1], { key: "End" });
    expect(document.activeElement).toBe(listRows[2]);
    fireEvent.keyDown(listRows[2], { key: "Home" });
    expect(document.activeElement).toBe(listRows[0]);

    fireEvent.keyDown(listRows[0], { key: "PageDown" });
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ top: expect.any(Number) }));
    fireEvent.keyDown(listRows[0], { key: "PageUp" });

    fireEvent.keyDown(listRows[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(listRows[1]);
    fireEvent.keyDown(listRows[1], { key: "Enter" });
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    expect(window.location.hash).toBe("#/events?event=ev-1");
    expect(document.querySelector('[data-testid="events-summary"]')).toHaveAttribute("role", "status");
    expect(document.querySelector('[data-testid="events-summary"]')).toHaveAttribute("aria-live", "polite");

    // Closing puts focus back on the row the event was opened from.
    const closeBtn = within(drawerEl()!)
      .getAllByRole("button", { name: "Close" })
      .find((b) => b.textContent === "Close")!;
    await user.click(closeBtn);
    await waitFor(() => expect(drawerEl()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(listRows[1]));
  });

  it("formats event times with the configured time format and timezone", async () => {
    mockServer({
      events: [person],
      config: { ui: { time_format: "24hour", timezone: "UTC", date_style: "short", time_style: "medium" } },
    });
    renderEvents();
    const cell = (await screen.findByText(/22:13:20/)).closest("td")!;
    expect(cell.textContent).toContain(dateOf(person.start_time, { time_format: "24hour", timezone: "UTC", date_style: "short", time_style: "medium" }));
  });

  it("uses cards and a sort picker on a phone-sized screen", async () => {
    stubMobileMatchMedia();
    const server = mockServer({ events: [person, car] });
    const user = userEvent.setup();
    renderEvents();

    expect(await screen.findByText("person")).toBeInTheDocument();
    expect(document.querySelector(".ant-table")).toBeNull();
    expect(document.querySelectorAll("[data-event-id]").length).toBeGreaterThanOrEqual(2);

    // Cards sort through the picker instead of table headers.
    await user.click(screen.getByRole("combobox", { name: "Sort events" }));
    await user.click(await screen.findByText("Oldest first", { selector: ".ant-select-item-option-content" }));
    await waitFor(() => expect(window.location.hash).toBe("#/events?sort=time:asc"));
    await waitFor(() => expect(server.listUrls).toContain("/api/events?sort=time:asc&limit=20"));

    const viewButtons = screen.getAllByRole("button", { name: "View" });
    await user.click(viewButtons[0]);
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    expect(window.location.hash).toBe("#/events?sort=time:asc&event=ev-1");
    expect(within(drawerEl()!).getByAltText("Snapshot of person on front")).toBeInTheDocument();

    const closeButton = within(drawerEl()!)
      .getAllByRole("button", { name: "Close" })
      .find((b) => b.textContent === "Close")!;
    await user.click(closeButton);
    await waitFor(() => expect(drawerEl()).toBeNull());

    // Deleting from a card asks the same styled confirmation as the table.
    const confirmSpy = vi.spyOn(window, "confirm");
    await user.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    await confirmPopconfirm(user);
    await waitFor(() => expect(server.deleteUrls).toEqual(["/api/events/ev-1"]));
    await waitFor(() => expect(screen.queryByText("person")).not.toBeInTheDocument());
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("pages the grid view with a pager and renders exactly the chosen columns", async () => {
    const many: EventItem[] = Array.from({ length: 34 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      camera: i % 2 === 0 ? "front" : "garage",
      label: i % 3 === 0 ? "person" : "car",
      start_time: 1_700_000_000 + i * 10,
    }));
    mockServer({ events: many });
    setHash("#/events?view=grid&columns=5");
    const user = userEvent.setup();
    renderEvents();

    await waitFor(() => expect(document.querySelectorAll('[data-testid="event-grid-card"]')).toHaveLength(20));
    const grid = screen.getByTestId("events-grid");
    expect(grid).toHaveAttribute("data-columns", "5");
    expect(grid.style.gridTemplateColumns).toBe("repeat(5, minmax(0, 1fr))");
    expect(screen.getByText("1–20 of 34 events")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(window.location.hash).toBe("#/events?page=2&view=grid&columns=5"));
    await waitFor(() => expect(document.querySelectorAll('[data-testid="event-grid-card"]')).toHaveLength(14));
    expect(screen.getByText("21–34 of 34 events")).toBeInTheDocument();

    window.history.back();
    await waitFor(() => expect(window.location.hash).toBe("#/events?view=grid&columns=5"));
    await waitFor(() => expect(document.querySelectorAll('[data-testid="event-grid-card"]')).toHaveLength(20));
    expect(grid.style.gridTemplateColumns).toBe("repeat(5, minmax(0, 1fr))");
  });

  it("tracks genuinely new events off page 1 and the pill takes the user to them", async () => {
    const many: EventItem[] = Array.from({ length: 34 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      camera: i % 2 === 0 ? "front" : "garage",
      label: i % 3 === 0 ? "person" : "car",
      start_time: 1_700_000_000 + i * 10,
    }));
    const server = mockServer({ events: many });
    setHash("#/events?page=2");
    renderEvents();
    await waitFor(() => expect(rows()).toHaveLength(14));
    expect(screen.getByText("21–34 of 34 events")).toBeInTheDocument();
    expect(screen.queryByTestId("new-events-pill")).not.toBeInTheDocument();

    // A genuinely new event arrives on page 1 while page 2 shifts by one row.
    server.addEvent({
      ...person,
      id: "ev-new",
      camera: "front",
      label: "person",
      start_time: 1_700_002_000,
      top_score: 0.99,
    });
    fireEvent(window, new Event("focus"));
    const pill = await screen.findByTestId("new-events-pill", undefined, { timeout: 5000 });
    // Only the new event counts, not the older row sliding onto page 2.
    expect(pill).toHaveTextContent("1 new event");
    await userEvent.setup().click(pill);
    await waitFor(() => expect(window.location.hash).toBe("#/events"), { timeout: 5000 });
    await waitFor(() => expect(document.querySelector('.ant-table-tbody tr[data-event-id="ev-new"]')).not.toBeNull(), {
      timeout: 5000,
    });
    expect(screen.queryByTestId("new-events-pill")).not.toBeInTheDocument();
  });

  it("finds new events under a non-default sort and the pill switches to newest first", async () => {
    const many: EventItem[] = Array.from({ length: 25 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      camera: "front",
      label: i === 24 ? "person" : "car",
      start_time: 1_700_000_000 + i * 10,
      top_score: 0.4 + i * 0.02,
    }));
    const server = mockServer({ events: many });
    setHash("#/events?sort=score:desc");
    renderEvents();
    await waitFor(() => expect(rows()).toHaveLength(20));

    server.addEvent({
      ...person,
      id: "ev-new",
      camera: "front",
      label: "person",
      start_time: 1_700_002_000,
      top_score: 0.01,
    });
    fireEvent(window, new Event("focus"));
    const pill = await screen.findByTestId("new-events-pill", undefined, { timeout: 5000 });
    expect(pill).toHaveTextContent("1 new event");
    // It does not show under the score sort, but jumps to the newest view.
    expect(document.querySelector('.ant-table-tbody tr[data-event-id="ev-new"]')).toBeNull();
    await userEvent.setup().click(pill);
    await waitFor(() => expect(window.location.hash).toBe("#/events"), { timeout: 5000 });
    await waitFor(() => expect(document.querySelector('.ant-table-tbody tr[data-event-id="ev-new"]')).not.toBeNull(), {
      timeout: 5000,
    });
  });

  it("shows the global drawer position and steps Prev/Next across page boundaries", async () => {
    const many: EventItem[] = Array.from({ length: 34 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      camera: "front",
      label: "person",
      start_time: 1_700_000_000 + i * 10,
    }));
    mockServer({ events: many });
    renderEvents();
    await waitFor(() => expect(rows()).toHaveLength(20));
    const user = userEvent.setup();

    // The 20th item of page 1 is position 20 of the 34 matching events.
    const lastRow = document.querySelectorAll(".ant-table-tbody tr.ant-table-row")[19] as HTMLElement;
    await user.click(within(lastRow).getByRole("button", { name: "View" }));
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    await waitFor(() => expect(within(drawerEl()!).getByText("20 / 34")).toBeInTheDocument());

    // Next at the page edge loads page 2 and opens item 21.
    await user.click(within(drawerEl()!).getByRole("button", { name: "Next event" }));
    await waitFor(() => expect(window.location.hash).toContain("page=2"), { timeout: 5000 });
    await waitFor(() => expect(window.location.hash).toContain("event=ev-13"), { timeout: 5000 });
    await waitFor(() => expect(within(drawerEl()!).getByText("21 / 34")).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(14));
    expect(within(drawerEl()!).getByRole("button", { name: "Previous event" })).toBeEnabled();

    // Previous from the first item of page 2 returns to item 20 on page 1.
    await user.click(within(drawerEl()!).getByRole("button", { name: "Previous event" }));
    await waitFor(() => expect(window.location.hash).toContain("event=ev-14"), { timeout: 5000 });
    await waitFor(() => expect(within(drawerEl()!).getByText("20 / 34")).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(rows()).toHaveLength(20));
  });

  it("locates a deep-linked event on another page and shows its global position", async () => {
    const many: EventItem[] = Array.from({ length: 34 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      camera: "front",
      label: "person",
      start_time: 1_700_000_000 + i * 10,
    }));
    mockServer({ events: many });
    setHash("#/events?event=ev-0");
    renderEvents();

    await waitFor(() => expect(window.location.hash).toBe("#/events?page=2&event=ev-0"), { timeout: 5000 });
    await waitFor(() => expect(drawerEl()).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(within(drawerEl()!).getByText("34 / 34")).toBeInTheDocument(), { timeout: 5000 });
    expect(within(drawerEl()!).getByRole("button", { name: "Next event" })).toBeDisabled();
    expect(within(drawerEl()!).getByRole("button", { name: "Previous event" })).toBeEnabled();
    await waitFor(() => expect(rows()).toHaveLength(14));
  });

  it("waits for delayed config before opening the configured Playback link", async () => {
    const ui = { timezone: "America/New_York", time_format: "12hour", time_style: "medium" };
    const start = Date.UTC(2026, 11, 21, 4, 30, 0) / 1000;
    const boundary: EventItem = { ...person, id: "ev-ny", start_time: start, end_time: start + 60 };
    let resolveConfig: (r: Response) => void = () => {};
    const configPromise = new Promise<Response>((resolve) => {
      resolveConfig = resolve;
    });
    stubFetch((url) => {
      if (url === "/api/config") return configPromise;
      if (url === "/api/cameras") return jsonResponse([{ name: "front", running_here: true }]);
      if (url === "/api/labels") return jsonResponse([]);
      if (url === "/api/sub_labels") return jsonResponse([]);
      if (url === "/api/events/ev-ny") return jsonResponse(boundary);
      if (url.startsWith("/api/events?")) return jsonResponse([boundary], 200, "OK", { "X-Total-Count": "1" });
      throw new Error(`unexpected request ${url}`);
    });
    window.history.replaceState(null, "", "/#/events?event=ev-ny");
    const user = userEvent.setup();
    renderEvents();

    await waitFor(() => expect(drawerEl()).not.toBeNull(), { timeout: 5000 });
    const link = within(drawerEl()!).getByRole("link", { name: /Open in Playback/ });
    expect(link).toHaveAttribute("href", playbackLink(boundary, {}));
    // Clicking before config resolves waits instead of opening a browser-zone link.
    await user.click(link);
    expect(window.location.hash).not.toContain("playback");

    resolveConfig(jsonResponse({ ui }));
    const expected = playbackLink(boundary, ui);
    expect(expected).toContain("day=2026-12-20");
    await waitFor(() => expect(window.location.hash).toBe(expected), { timeout: 5000 });
  });
});

describe("Events face filter", () => {
  it("filters events by a deep-linked face, shows the chip and clears it", async () => {
    const user = userEvent.setup();
    setHash("#/events?face=p1");
    const alexEvent: EventItem = {
      ...person,
      id: "ev-alex",
      faces: [{ person_id: "p1", name: "Alex", known: true, score: 0.92 }],
    };
    const other: EventItem = { ...car, id: "ev-other" };
    const server = mockServer({
      events: [alexEvent, other],
      faces: [
        {
          id: "p1",
          name: "Alex",
          known: true,
          face_count: 3,
          event_count: 1,
          first_seen: 1,
          last_seen: 2,
          cameras: ["front"],
          thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg",
        },
      ],
    });
    renderEvents();

    expect(await screen.findByText("Face: Alex")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toContain("person");
    expect(screen.getByText("1 event", { exact: true })).toBeInTheDocument();
    expect(server.listUrls.some((u) => u.includes("face=p1"))).toBe(true);
    expect(window.location.hash).toBe("#/events?face=p1");
    expect(screen.getByRole("combobox", { name: "Filter by face" }).closest(".ant-select")).toHaveTextContent("Alex");

    await user.click(screen.getByLabelText("Remove Face: Alex"));
    await waitFor(() => expect(rows()).toHaveLength(2));
    await waitFor(() => expect(screen.getByText("2 events", { exact: true })).toBeInTheDocument());
    expect(screen.queryByText("Face: Alex")).not.toBeInTheDocument();
    expect(server.listUrls.some((u) => !u.includes("face=") && u.includes("limit=20"))).toBe(true);
    expect(window.location.hash).toBe("#/events");
  });

  it("keeps the face filter in history and clears it with Clear filters", async () => {
    const user = userEvent.setup();
    setHash("#/events?labels=person");
    const alexEvent: EventItem = {
      ...person,
      id: "ev-alex",
      faces: [{ person_id: "p1", name: "Alex", known: true, score: 0.9 }],
    };
    const other: EventItem = { ...person, id: "ev-other", faces: [] };
    const server = mockServer({
      events: [alexEvent, other],
      faces: [{ id: "p1", name: "Alex", known: true }],
    });
    renderEvents();
    await waitFor(() => expect(rows()).toHaveLength(2));

    await user.click(screen.getByRole("combobox", { name: "Filter by face" }));
    await user.click(await screen.findByText("Alex", { selector: ".ant-select-item-option-content" }));
    expect(await screen.findByText("Face: Alex")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(server.listUrls.some((u) => u.includes("face=p1") && u.includes("labels=person"))).toBe(true);
    expect(window.location.hash).toContain("face=p1");
    expect(window.location.hash).toContain("labels=person");

    await user.click(screen.getByRole("button", { name: /Clear filters/ }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText("Face: Alex")).not.toBeInTheDocument());
    expect(window.location.hash).toBe("#/events");
    expect(screen.getByRole("combobox", { name: "Filter by face" })).toBeInTheDocument();
  });
});
