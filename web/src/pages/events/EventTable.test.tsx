import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventTable from "./EventTable";
import { DEFAULT_SORT, emptyFilters, type EventFilters } from "./filters";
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
  entered_zones: [],
  stationary: true,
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

function renderTable(over: Partial<ComponentProps<typeof EventTable>> = {}) {
  const props: ComponentProps<typeof EventTable> = {
    events: [car, person],
    total: 2,
    loading: false,
    filters: emptyFilters(),
    onOpen: vi.fn(),
    onDelete: vi.fn(),
    onSortChange: vi.fn(),
    onPageChange: vi.fn(),
    ...over,
  };
  return { props, ...render(<EventTable {...props} />) };
}

describe("EventTable", () => {
  it("shows the columns, details and states of each event", () => {
    renderTable();

    const head = document.querySelector(".ant-table-thead")!;
    for (const name of ["Time", "Picture", "Camera", "Label", "Zones", "Score", "State"]) {
      expect(within(head as HTMLElement).getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText("front")).toBeInTheDocument();
    expect(screen.getByText("garage")).toBeInTheDocument();
    expect(screen.getByText("person")).toBeInTheDocument();
    expect(screen.getByText("adult")).toBeInTheDocument();
    expect(screen.getByText("stationary")).toBeInTheDocument();
    expect(screen.getByText("porch")).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("1m 5s")).toBeInTheDocument();
    expect(screen.getByText("ended")).toBeInTheDocument();
    expect(screen.getByText("going")).toBeInTheDocument();
    // Rows are keyboard focusable and identifiable for list navigation.
    const rows = document.querySelectorAll(".ant-table-tbody tr.ant-table-row");
    expect(rows[0]).toHaveAttribute("data-event-id", "ev-2");
    expect(rows[0]).toHaveAttribute("tabindex", "0");
    expect(rows[1]).toHaveAttribute("data-event-id", "ev-1");
  });

  it("formats times with the configured time format and timezone", () => {
    renderTable({ ui: { time_format: "24hour", timezone: "UTC", date_style: "short" }, events: [person], total: 1 });
    expect(screen.getByText(/22:13:20/)).toBeInTheDocument();
  });

  it("opens an event and asks for confirmation before deleting from its row", async () => {
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const user = userEvent.setup();
    renderTable({ onOpen, onDelete });

    const row = screen.getByText("person").closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "View" }));
    expect(onOpen).toHaveBeenCalledWith(person);

    await user.click(within(row).getByRole("button", { name: "Delete" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(await screen.findByText("Delete this event?")).toBeInTheDocument();
    expect(screen.getByText("Its recordings stay.")).toBeInTheDocument();
    await user.click(within(document.querySelector(".ant-popconfirm") as HTMLElement).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(person));

    const thumb = screen.getByRole("button", { name: "Open car event on garage" });
    await user.click(thumb);
    expect(onOpen).toHaveBeenCalledWith(car);
  });

  it("marks the delete button of the event being deleted as loading", () => {
    renderTable({ deletingId: "ev-1" });
    const row = screen.getByText("person").closest("tr")!;
    expect(within(row).getByRole("button", { name: /Delete/ })).toHaveClass("ant-btn-loading");
  });

  it("asks for sorting when a sortable header is clicked", async () => {
    const onSortChange = vi.fn();
    const user = userEvent.setup();
    renderTable({ onSortChange });

    const head = document.querySelector(".ant-table-thead")!;
    await user.click(within(head as HTMLElement).getByText("Score"));
    expect(onSortChange).toHaveBeenLastCalledWith({ field: "score", order: "desc" });

    await user.click(within(head as HTMLElement).getByText("Camera"));
    expect(onSortChange).toHaveBeenLastCalledWith({ field: "camera", order: "asc" });

    await user.click(within(head as HTMLElement).getByText("Label"));
    expect(onSortChange).toHaveBeenLastCalledWith({ field: "label", order: "asc" });

    // Time is the default descending sort; the next click flips it.
    await user.click(within(head as HTMLElement).getByText("Time"));
    expect(onSortChange).toHaveBeenLastCalledWith({ field: "time", order: "asc" });
  });

  it("does not change the sort when the page changes, and turns pages", async () => {
    const onSortChange = vi.fn();
    const onPageChange = vi.fn();
    const user = userEvent.setup();
    renderTable({ total: 45, filters: { ...emptyFilters(), sort: { ...DEFAULT_SORT } }, onSortChange, onPageChange });

    expect(screen.getByText("1–20 of 45 events")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Page 2" }));
    expect(onPageChange).toHaveBeenCalledWith(2, 20);
    expect(onSortChange).not.toHaveBeenCalled();
  });

  it("sends the sort change when the active sort column cycles off", async () => {
    const onSortChange = vi.fn();
    const user = userEvent.setup();
    const filters: EventFilters = { ...emptyFilters(), sort: { field: "score", order: "asc" } };
    renderTable({ filters, onSortChange });

    const head = document.querySelector(".ant-table-thead")!;
    await user.click(within(head as HTMLElement).getByText("Score"));
    // The third state of a sorted column goes back to the default order.
    await waitFor(() => expect(onSortChange).toHaveBeenCalledWith(DEFAULT_SORT));
  });

  it("shows the empty state, loading skeleton and custom empty text", () => {
    const { rerender } = render(
      <EventTable
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
        onSortChange={() => {}}
        onPageChange={() => {}}
      />,
    );
    expect(document.querySelector(".ant-empty-description")).toHaveTextContent("No events.");

    rerender(
      <EventTable
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        emptyText={<p>No events match the filters.</p>}
        onOpen={() => {}}
        onDelete={() => {}}
        onSortChange={() => {}}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByText("No events match the filters.")).toBeInTheDocument();

    rerender(
      <EventTable
        events={[]}
        total={0}
        loading
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
        onSortChange={() => {}}
        onPageChange={() => {}}
      />,
    );
    expect(document.querySelectorAll(".ant-skeleton").length).toBeGreaterThan(0);
    expect(document.querySelector(".ant-empty-description")).toBeNull();
  });

  it("keeps camera names on one line and exposes the full name as a title", () => {
    const longName: EventRow = { ...person, id: "ev-long", camera: "front_yard_north" };
    renderTable({ events: [longName], total: 1 });
    const cell = screen.getByText("front_yard_north").closest('[title="front_yard_north"]') as HTMLElement;
    expect(cell).not.toBeNull();
    expect(cell.style.whiteSpace).toBe("nowrap");
    // The table scrolls horizontally instead of squeezing camera names.
    const content = document.querySelector(".ant-table-content") as HTMLElement | null;
    if (content) expect(content.style.overflowX || content.style.overflow).toBeTruthy();
  });
});
