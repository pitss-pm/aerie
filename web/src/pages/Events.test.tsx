import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Events from "./Events";
import type { Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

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

const person: Event = {
  id: "ev-1",
  camera: "front",
  label: "person",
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

const car: Event = {
  ...person,
  id: "ev-2",
  camera: "garage",
  label: "car",
  start_time: 1_700_000_100,
  end_time: null,
  score: 0.7,
  top_score: 0.75,
};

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

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Events", () => {
  it("shows the table rows of the events answer", async () => {
    stubFetch(() => jsonResponse([person, car]));
    render(<Events />);

    expect(await screen.findByText("front")).toBeInTheDocument();
    expect(screen.getByText("garage")).toBeInTheDocument();
    expect(screen.getByText("person")).toBeInTheDocument();
    expect(screen.getByText("car")).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
    // An event with an end is ended; one without is still going.
    expect(screen.getByText("ended")).toBeInTheDocument();
    expect(screen.getByText("going")).toBeInTheDocument();
  });

  it("deletes an event after confirmation and reloads the list", async () => {
    let events = [person, car];
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/events?limit=100" && !init?.method) return jsonResponse(events);
      if (url === `/api/events/${person.id}` && init?.method === "DELETE") {
        events = [car];
        return jsonResponse({ deleted: true });
      }
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<Events />);

    const label = await screen.findByText("person");
    const row = label.closest("tr");
    expect(row).not.toBeNull();
    await user.click(within(row!).getByRole("button", { name: "Delete" }));

    expect(window.confirm).toHaveBeenCalledWith("Delete this event? The recordings stay.");
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/events/${person.id}`, { method: "DELETE" }),
    );
    // The reload asks for the list again, and the deleted row is gone.
    await waitFor(() => {
      const gets = fetchMock.mock.calls.filter(([url, init]) => url === "/api/events?limit=100" && !init?.method);
      expect(gets).toHaveLength(2);
    });
    await waitFor(() => expect(screen.queryByText("person")).not.toBeInTheDocument());
  });

  it("does not delete when the confirmation is refused", async () => {
    const fetchMock = stubFetch(() => jsonResponse([person]));
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    render(<Events />);

    await screen.findByText("person");
    await user.click(screen.getAllByRole("button", { name: "Delete" })[0]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("applies filters from the address bar, hides low scores and sorts, then clears", async () => {
    const adult = { ...person, sub_label: "adult" };
    const low = { ...person, id: "ev-3", sub_label: "adult", start_time: 1_700_000_050, top_score: 0.85 };
    const child = { ...person, id: "ev-4", sub_label: "child", start_time: 1_700_000_070, top_score: 0.88 };
    const all = [adult, car, low, child];
    setHash(
      "#/events?cameras=front&labels=person&sub_label=adult&after=1700000000&before=1700000100&min_score=0.8&sort=score:asc&size=10",
    );
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?cameras=front&labels=person&after=1700000000&before=1700000100&limit=100") {
        return jsonResponse(all);
      }
      if (url === "/api/events?limit=100") return jsonResponse(all);
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    // The chips show every filter that is on.
    expect(await screen.findByText("2 of 4 events")).toBeInTheDocument();
    expect(screen.getByText("Camera: front")).toBeInTheDocument();
    expect(screen.getByText("Label: person")).toBeInTheDocument();
    expect(screen.getByText("Sub-label: adult")).toBeInTheDocument();
    expect(screen.getByText("Score ≥ 80%")).toBeInTheDocument();
    expect(screen.getByText(/^From /)).toBeInTheDocument();
    expect(screen.getByText(/^Until /)).toBeInTheDocument();

    // Lowest score first; the car and the child are hidden by score/sub-label.
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain("85%");
    expect(rows()[1]).toContain("92%");
    expect(screen.queryByText("car")).not.toBeInTheDocument();
    expect(screen.queryByText("child")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/events?cameras=front&labels=person&after=1700000000&before=1700000100&limit=100",
      undefined,
    );

    await user.click(screen.getByRole("button", { name: /Clear filters/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events?limit=100", undefined));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(screen.queryByText("Camera: front")).not.toBeInTheDocument();
    expect(screen.getByText("4 events")).toBeInTheDocument();
    // Sort and page size are kept after clearing.
    expect(window.location.hash).toBe("#/events?sort=score:asc&size=10");
  });

  it("removes a single filter chip", async () => {
    setHash("#/events?cameras=front&labels=person");
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?cameras=front&labels=person&limit=100") return jsonResponse([person]);
      if (url === "/api/events?labels=person&limit=100") return jsonResponse([person, car]);
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    expect(await screen.findByText("Camera: front")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Remove Camera: front"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events?labels=person&limit=100", undefined));
    await waitFor(() => expect(screen.getByText("garage")).toBeInTheDocument());
    expect(screen.queryByText("Camera: front")).not.toBeInTheDocument();
    expect(screen.getByText("Label: person")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/events?labels=person");
  });

  it("follows a hash change from navigation", async () => {
    setHash("#/events?cameras=front");
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?cameras=front&limit=100") return jsonResponse([person]);
      if (url === "/api/events?labels=car&limit=100") return jsonResponse([car]);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Events />);
    expect(await screen.findByText("Camera: front")).toBeInTheDocument();

    window.history.replaceState(null, "", "/#/events?labels=car");
    window.dispatchEvent(new Event("hashchange"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events?labels=car&limit=100", undefined));
    expect(await screen.findByText("Label: car")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByText("garage")).toBeInTheDocument();
  });

  it("sorts from the table header and pages without refetching", async () => {
    const many: Event[] = Array.from({ length: 12 }, (_, i) => ({
      ...person,
      id: `ev-${i}`,
      camera: i % 2 === 0 ? "front" : "garage",
      label: i % 3 === 0 ? "person" : "car",
      start_time: 1_700_000_000 + i * 10,
      top_score: i / 20,
    }));
    setHash("#/events?size=10");
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?limit=100") return jsonResponse(many);
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    expect(await screen.findByText("12 events")).toBeInTheDocument();
    expect(screen.getByText("1–10 of 12 events")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(rows()[0]).toContain("55%");

    // fireEvent avoids jsdom treating the pager's href-less <a> as a navigation.
    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain("5%");
    expect(rows()[1]).toContain("0%");
    expect(window.location.hash).toBe("#/events?page=2&size=10");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Sorting from the header goes back to the first page.
    const head = document.querySelector(".ant-table-thead") as HTMLElement;
    await user.click(within(head).getByText("Score"));
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(rows()[0]).toContain("55%");
    expect(window.location.hash).toBe("#/events?sort=score:desc&size=10");

    await user.click(within(head).getByText("Score"));
    await waitFor(() => expect(rows()[0]).toContain("0%"));
    expect(window.location.hash).toBe("#/events?sort=score:asc&size=10");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the open event in the address bar, steps through events and deletes from the drawer", async () => {
    const adult: Event = {
      ...person,
      sub_label: "adult",
      zones: ["porch"],
      entered_zones: ["porch", "driveway"],
      box: [10, 20, 110, 140],
    };
    const delivery: Event = { ...car, sub_label: "delivery", has_snapshot: true };
    let events = [adult, delivery];
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/events?limit=100" && !init?.method) return jsonResponse(events);
      if (url === "/api/events/ev-1" && init?.method === "DELETE") {
        events = [delivery];
        return jsonResponse({ success: true, message: "Event ev-1 deleted" });
      }
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    const row = (await screen.findByText("person")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "View" }));
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    const drawer = drawerEl()!;

    // The open event is in the address bar.
    expect(window.location.hash).toBe("#/events?event=ev-1");
    expect(within(drawer).getByText("2 / 2")).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Next event" })).toBeDisabled();
    expect(within(drawer).getByAltText("Snapshot of person on front")).toHaveAttribute(
      "src",
      "/api/events/ev-1/snapshot.jpg",
    );
    const video = drawer.querySelector("video")!;
    expect(video).toHaveAttribute("src", "/api/events/ev-1/clip.mp4");
    expect(video).toHaveAttribute("poster", "/api/events/ev-1/snapshot.jpg");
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

    // Delete asks for confirmation first, then closes the drawer and reloads.
    await user.click(within(drawerEl()!).getByRole("button", { name: /Delete event/ }));
    expect(await screen.findByText("Delete this event?")).toBeInTheDocument();
    expect(screen.getByText("Its recordings stay.")).toBeInTheDocument();
    const pop = document.querySelector(".ant-popconfirm") as HTMLElement;
    await user.click(within(pop).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events/ev-1", { method: "DELETE" }));
    await waitFor(() => expect(drawerEl()).toBeNull());
    await waitFor(() => expect(screen.queryByText("person")).not.toBeInTheDocument());
    expect(window.location.hash).toBe("#/events");
    const gets = fetchMock.mock.calls.filter(([url, init]) => url === "/api/events?limit=100" && !init?.method);
    expect(gets).toHaveLength(2);
  });

  it("shows a delete failure in the drawer and keeps the event", async () => {
    stubFetch((url, init) => {
      if (url === "/api/events?limit=100" && !init?.method) return jsonResponse([person]);
      if (url === "/api/events/ev-1" && init?.method === "DELETE") {
        return jsonResponse({ message: "the event is locked" }, 500, "Internal Server Error");
      }
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    const row = (await screen.findByText("person")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "View" }));
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    await user.click(within(drawerEl()!).getByRole("button", { name: /Delete event/ }));
    await user.click(within(document.querySelector(".ant-popconfirm") as HTMLElement).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("The event could not be deleted")).toBeInTheDocument();
    expect(screen.getAllByText("the event is locked").length).toBeGreaterThan(0);
    expect(drawerEl()).not.toBeNull();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("person");
  });

  it("shows a row delete failure without removing the event", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/events?limit=100" && !init?.method) return jsonResponse([person, car]);
      if (url === "/api/events/ev-1" && init?.method === "DELETE") {
        return jsonResponse({ message: "cannot delete event" }, 500, "Internal Server Error");
      }
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<Events />);

    const row = (await screen.findByText("person")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("The event could not be deleted")).toBeInTheDocument();
    expect(screen.getByText("cannot delete event")).toBeInTheDocument();
    expect(screen.getByText("person")).toBeInTheDocument();
    const gets = fetchMock.mock.calls.filter(([url, init]) => url === "/api/events?limit=100" && !init?.method);
    expect(gets).toHaveLength(1);
  });

  it("shows an error state and recovers with Try again", async () => {
    let fail = true;
    stubFetch(() =>
      fail ? jsonResponse({ message: "events are down" }, 500, "Internal Server Error") : jsonResponse([person]),
    );
    const user = userEvent.setup();
    render(<Events />);

    expect(await screen.findByText("The events cannot be read")).toBeInTheDocument();
    expect(screen.getByText("events are down")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("front")).toBeInTheDocument();
    expect(screen.queryByText("The events cannot be read")).not.toBeInTheDocument();
  });

  it("shows an empty filtered state and clears all filters", async () => {
    setHash("#/events?cameras=front&labels=dog");
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?cameras=front&labels=dog&limit=100") return jsonResponse([]);
      if (url === "/api/events?limit=100") return jsonResponse([car]);
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    expect(await screen.findByText("No events match the filters.")).toBeInTheDocument();
    expect(screen.getByText("0 events")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear all filters" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events?limit=100", undefined));
    expect(await screen.findByText("garage")).toBeInTheDocument();
    expect(screen.queryByText("No events match the filters.")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#/events");
  });

  it("fetches a linked event that is not in the list", async () => {
    setHash("#/events?event=ev-9");
    const dog: Event = {
      ...person,
      id: "ev-9",
      camera: "side",
      label: "dog",
      sub_label: "puppy",
      end_time: null,
      has_clip: false,
      has_snapshot: false,
    };
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?limit=100") return jsonResponse([person]);
      if (url === "/api/events/ev-9") return jsonResponse(dog);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Events />);

    await waitFor(() => expect(drawerEl()).not.toBeNull());
    await waitFor(() => expect(cellValue("Camera")).toBe("side"));
    const drawer = drawerEl()!;
    expect(within(drawer).getAllByText("dog").length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText("puppy").length).toBeGreaterThan(0);
    expect(cellValue("State")).toBe("Ongoing");
    expect(within(drawer).getByText("No clip was kept for this event.")).toBeInTheDocument();
    expect(within(drawer).getByText("No snapshot was kept for this event.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/events/ev-9", undefined);
  });

  it("says when a linked event does not exist and closes the drawer", async () => {
    setHash("#/events?event=ev-404");
    stubFetch((url) => {
      if (url === "/api/events?limit=100") return jsonResponse([]);
      if (url === "/api/events/ev-404") return jsonResponse({ message: "Event not found." }, 404, "Not Found");
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    expect(await screen.findByText("The event cannot be read")).toBeInTheDocument();
    expect(screen.getAllByText("Event not found.").length).toBeGreaterThan(0);
    const close = screen.getAllByRole("button", { name: "Close" }).find((b) => b.textContent === "Close")!;
    await user.click(close);
    await waitFor(() => expect(drawerEl()).toBeNull());
    expect(window.location.hash).toBe("#/events");
  });

  it("loads cameras, labels and zones when a filter list is first opened, then filters", async () => {
    setHash("#/events");
    const fetchMock = stubFetch((url) => {
      if (url === "/api/events?limit=100") return jsonResponse([person, car]);
      if (url === "/api/events?cameras=garage&limit=100") return jsonResponse([car]);
      if (url === "/api/events?cameras=garage&zones=driveway&limit=100") return jsonResponse([]);
      if (url === "/api/cameras") return jsonResponse([{ name: "front", running_here: true }, { name: "garage", running_here: true }]);
      if (url === "/api/labels") return jsonResponse(["person", "car"]);
      if (url === "/api/config") {
        return jsonResponse({ cameras: { front: { zones: { driveway: {} } }, garage: { zones: {} } } });
      }
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);
    expect(await screen.findByText("person")).toBeInTheDocument();
    // Nothing beyond the list is fetched up front.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("combobox", { name: "Filter by camera" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/cameras", undefined));
    const garage = await screen.findByText("garage", { selector: ".ant-select-item-option-content" });
    await user.click(garage);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events?cameras=garage&limit=100", undefined));
    expect(await screen.findByText("Camera: garage")).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toContain("car");

    // Zones from the config are offered too.
    await user.click(screen.getByRole("combobox", { name: "Filter by zone" }));
    const driveway = await screen.findByText("driveway", { selector: ".ant-select-item-option-content" });
    await user.click(driveway);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events?cameras=garage&zones=driveway&limit=100", undefined));
    expect(await screen.findByText("No events match the filters.")).toBeInTheDocument();
  });

  it("uses cards and a sort picker on a phone-sized screen", async () => {
    stubMobileMatchMedia();
    setHash("#/events");
    let events = [person, car];
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/events?limit=100" && !init?.method) return jsonResponse(events);
      if (url === "/api/events/ev-1" && init?.method === "DELETE") {
        events = [car];
        return jsonResponse({ success: true });
      }
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Events />);

    expect(await screen.findByText("front")).toBeInTheDocument();
    expect(document.querySelector(".ant-table")).toBeNull();
    expect(document.querySelectorAll(".ant-card").length).toBeGreaterThanOrEqual(2);

    // Cards sort through the picker instead of table headers.
    await user.click(screen.getByRole("combobox", { name: "Sort events" }));
    await user.click(await screen.findByText("Oldest first", { selector: ".ant-select-item-option-content" }));
    await waitFor(() => expect(window.location.hash).toBe("#/events?sort=time:asc"));

    const viewButtons = screen.getAllByRole("button", { name: "View" });
    await user.click(viewButtons[0]);
    await waitFor(() => expect(drawerEl()).not.toBeNull());
    expect(window.location.hash).toBe("#/events?sort=time:asc&event=ev-1");
    expect(within(drawerEl()!).getByAltText("Snapshot of person on front")).toBeInTheDocument();

    // Deleting from a card asks the same confirmation as the table.
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const closeButton = within(drawerEl()!)
      .getAllByRole("button", { name: "Close" })
      .find((b) => b.textContent === "Close")!;
    await user.click(closeButton);
    await waitFor(() => expect(drawerEl()).toBeNull());
    await user.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/events/ev-1", { method: "DELETE" }));
    await waitFor(() => expect(screen.queryByText("front")).not.toBeInTheDocument());
  });
});
