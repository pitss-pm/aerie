import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventGridView, { gridSpan, gridTemplateColumns } from "./EventGridView";
import { emptyFilters } from "./filters";
import type { EventRow } from "./useEvents";
import { stubAntdEnvironment } from "../../test/helpers";

const person: EventRow = {
  id: "ev-1",
  camera: "front",
  label: "person",
  sub_label: "adult",
  start_time: 1_700_000_000,
  end_time: 1_700_000_065,
  score: 0.8,
  top_score: 0.92,
  stationary: false,
  box: [0, 0, 10, 10],
  zones: [],
  entered_zones: ["porch"],
  has_clip: true,
  has_snapshot: true,
};

const car: EventRow = {
  ...person,
  id: "ev-2",
  camera: "garage",
  label: "car",
  sub_label: null,
  start_time: 1_700_000_100,
  end_time: null,
  score: 0.7,
  top_score: 0.75,
  stationary: true,
  entered_zones: [],
  has_clip: false,
  has_snapshot: false,
};

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EventGridView", () => {
  it("lays cards out by column count with overlays and metadata", () => {
    render(
      <EventGridView
        events={[person, car]}
        total={2}
        loading={false}
        filters={{ ...emptyFilters(), columns: 3 }}
        onOpen={() => {}}
        onDelete={() => {}}
      />,
    );

    const grid = screen.getByTestId("events-grid");
    expect(grid).toHaveAttribute("data-columns", "3");
    expect(document.querySelectorAll('[data-testid="event-grid-card"]')).toHaveLength(2);
    const cols = document.querySelectorAll("[data-grid-column]");
    expect(cols[0]).toHaveAttribute("data-grid-column", "3");
    expect(gridSpan(2)).toBe(12);
    expect(gridSpan(3)).toBe(8);
    expect(gridSpan(4)).toBe(6);
    expect(gridSpan(8)).toBe(3);
    expect(gridTemplateColumns(5)).toBe("repeat(5, minmax(0, 1fr))");
    expect(grid.style.gridTemplateColumns).toBe("repeat(3, minmax(0, 1fr))");

    // Thumbnails carry the label and score overlays; cards carry details.
    expect(screen.getByText("person · adult")).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
    expect(screen.getByText("front")).toBeInTheDocument();
    expect(screen.getByText(/1m 5s/)).toBeInTheDocument();
    expect(screen.getByText(/ongoing/)).toBeInTheDocument();
    expect(screen.getByText("stationary")).toBeInTheDocument();
    expect(screen.getByText("porch")).toBeInTheDocument();
    expect(screen.getByText("score 75%")).toBeInTheDocument();
  });

  it("opens a card and confirms before deleting", async () => {
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const user = userEvent.setup();
    render(
      <EventGridView
        events={[person, car]}
        total={2}
        loading={false}
        filters={{ ...emptyFilters(), columns: 4 }}
        onOpen={onOpen}
        onDelete={onDelete}
      />,
    );

    const frontCard = screen.getByText("front").closest('[data-testid="event-grid-card"]') as HTMLElement;
    await user.click(within(frontCard).getByRole("button", { name: "Open person event on front" }));
    expect(onOpen).toHaveBeenCalledWith(person);

    await user.click(within(frontCard).getByRole("button", { name: "View" }));
    expect(onOpen).toHaveBeenCalledTimes(2);

    await user.click(within(frontCard).getByRole("button", { name: "Delete" }));
    expect(onDelete).not.toHaveBeenCalled();
    const pop = await screen.findByText("Delete this event?");
    expect(pop).toBeInTheDocument();
    await user.click(within(document.querySelector(".ant-popconfirm") as HTMLElement).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(person));
  });

  it("shows skeletons, empty text and the default empty state", () => {
    const { rerender } = render(
      <EventGridView
        events={[]}
        total={0}
        loading
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(document.querySelectorAll(".ant-skeleton").length).toBeGreaterThan(0);

    rerender(
      <EventGridView
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByText("No events.")).toBeInTheDocument();

    rerender(
      <EventGridView
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        emptyText={<p>Nothing here.</p>}
        onOpen={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByText("Nothing here.")).toBeInTheDocument();
  });

  it("renders exactly N columns for every option including 5", () => {
    for (const columns of [2, 3, 4, 5, 6, 7, 8]) {
      const { unmount } = render(
        <EventGridView
          events={[person, car]}
          total={2}
          loading={false}
          filters={{ ...emptyFilters(), columns }}
          onOpen={() => {}}
          onDelete={() => {}}
        />,
      );
      const grid = screen.getByTestId("events-grid");
      expect(grid).toHaveAttribute("data-columns", String(columns));
      expect(grid.style.gridTemplateColumns).toBe(`repeat(${columns}, minmax(0, 1fr))`);
      expect(document.querySelectorAll("[data-grid-column]")).toHaveLength(2);
      expect(document.querySelector("[data-grid-column]")).toHaveAttribute("data-grid-column", String(columns));
      unmount();
    }
  });

  it("pages through the server result with a pager and total", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    const { rerender } = render(
      <EventGridView
        events={[person, car]}
        total={34}
        loading={false}
        filters={{ ...emptyFilters(), page: 1, size: 20 }}
        onOpen={() => {}}
        onDelete={() => {}}
        onPageChange={onPageChange}
      />,
    );
    expect(screen.getByText("1–20 of 34 events")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Page 2" }));
    expect(onPageChange).toHaveBeenCalledWith(2, 20);

    rerender(
      <EventGridView
        events={[person]}
        total={34}
        loading={false}
        filters={{ ...emptyFilters(), page: 2, size: 20 }}
        onOpen={() => {}}
        onDelete={() => {}}
        onPageChange={onPageChange}
      />,
    );
    expect(screen.getByText("21–34 of 34 events")).toBeInTheDocument();
    expect(screen.getByTestId("event-grid-card")).toBeInTheDocument();
  });
});
