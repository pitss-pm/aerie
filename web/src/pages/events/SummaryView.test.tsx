import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SummaryView, { groupByLabel } from "./SummaryView";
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

const person2: EventRow = { ...person, id: "ev-2", camera: "garage", start_time: 1_700_000_200 };
const car: EventRow = { ...person, id: "ev-3", label: "car", sub_label: null, start_time: 1_700_000_100 };

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SummaryView", () => {
  it("groups events by label, largest group first", () => {
    expect(groupByLabel([person, car, person2]).map((g) => [g.label, g.events.length])).toEqual([
      ["person", 2],
      ["car", 1],
    ]);
    expect(groupByLabel([])).toEqual([]);
  });

  it("renders label groups with counts, thumbnails and filters by label on View all", async () => {
    const onFilterLabel = vi.fn();
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(
      <SummaryView
        events={[person, car, person2]}
        total={3}
        loading={false}
        filters={emptyFilters()}
        onOpen={onOpen}
        onDelete={() => {}}
        onFilterLabel={onFilterLabel}
      />,
    );

    expect(screen.getByTestId("summary-group-person")).toHaveTextContent("person");
    expect(screen.getByTestId("summary-group-person")).toHaveTextContent("2 on this page");
    expect(screen.getByTestId("summary-group-car")).toHaveTextContent("1 on this page");
    // Person group has two thumbnails, car group one.
    expect(screen.getAllByRole("button", { name: /Open person event/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /Open car event/ })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Open car event on front" }));
    expect(onOpen).toHaveBeenCalledWith(car);

    await user.click(screen.getByRole("button", { name: "View all car events" }));
    expect(onFilterLabel).toHaveBeenCalledWith("car");

    // Deleting from a thumbnail uses the styled confirmation too.
    const onDelete = vi.fn();
    cleanup();
    render(
      <SummaryView
        events={[person]}
        total={1}
        loading={false}
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={onDelete}
        onFilterLabel={() => {}}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Delete person event on front" }));
    await user.click(within(document.querySelector(".ant-popconfirm") as HTMLElement).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(person));
  });

  it("notes when the summary only covers the loaded page", () => {
    render(
      <SummaryView
        events={[person]}
        total={373}
        loading={false}
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
        onFilterLabel={() => {}}
      />,
    );
    expect(screen.getByText(/this page of 1 of 373 events/)).toBeInTheDocument();
  });

  it("shows skeletons, empty text and the default empty state", () => {
    const { rerender } = render(
      <SummaryView
        events={[]}
        total={0}
        loading
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
        onFilterLabel={() => {}}
      />,
    );
    expect(document.querySelectorAll(".ant-skeleton").length).toBeGreaterThan(0);

    rerender(
      <SummaryView
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
        onFilterLabel={() => {}}
      />,
    );
    expect(screen.getByText("No events.")).toBeInTheDocument();

    rerender(
      <SummaryView
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        emptyText={<p>Nothing here.</p>}
        onOpen={() => {}}
        onDelete={() => {}}
        onFilterLabel={() => {}}
      />,
    );
    expect(screen.getByText("Nothing here.")).toBeInTheDocument();
  });
});
