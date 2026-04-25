import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Events from "./Events";
import type { Event } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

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

beforeEach(() => {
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
});
