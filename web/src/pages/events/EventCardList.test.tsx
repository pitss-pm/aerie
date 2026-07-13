import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventCardList from "./EventCardList";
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

describe("EventCardList", () => {
  it("shows event cards with details, actions and a delete confirmation", async () => {
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const user = userEvent.setup();
    render(
      <EventCardList
        events={[person, car]}
        total={2}
        loading={false}
        filters={emptyFilters()}
        onOpen={onOpen}
        onDelete={onDelete}
        onPageChange={() => {}}
      />,
    );

    expect(screen.getByText("front")).toBeInTheDocument();
    expect(screen.getByText("garage")).toBeInTheDocument();
    expect(screen.getByText("person")).toBeInTheDocument();
    expect(screen.getByText("adult")).toBeInTheDocument();
    expect(screen.getByText(/1m 5s/)).toBeInTheDocument();
    expect(screen.getByText(/ongoing/)).toBeInTheDocument();
    expect(screen.getByText("score 92%")).toBeInTheDocument();
    expect(screen.getByText("score 75%")).toBeInTheDocument();
    expect(screen.getByText("porch")).toBeInTheDocument();
    expect(screen.getByText("ended")).toBeInTheDocument();
    expect(screen.getByText("going")).toBeInTheDocument();
    expect(screen.getAllByText(/just now|ago|2023/).length).toBeGreaterThan(0);

    const cards = document.querySelectorAll("[data-event-id]");
    expect(cards[0]).toHaveAttribute("data-event-id", "ev-1");
    expect(cards[0]).toHaveAttribute("tabindex", "0");

    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await user.click(deleteButtons[0]);
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(within(document.querySelector(".ant-popconfirm") as HTMLElement).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(person));

    const viewButtons = screen.getAllByRole("button", { name: "View" });
    await user.click(viewButtons[1]);
    expect(onOpen).toHaveBeenCalledWith(car);
  });

  it("turns pages", async () => {
    const onPageChange = vi.fn();
    const user = userEvent.setup();
    const many = Array.from({ length: 20 }, (_, i) => ({ ...person, id: `ev-${i}` }));
    render(
      <EventCardList
        events={many}
        total={45}
        loading={false}
        filters={{ ...emptyFilters(), page: 1 }}
        onOpen={() => {}}
        onDelete={() => {}}
        onPageChange={onPageChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Page 2" }));
    expect(onPageChange).toHaveBeenCalledWith(2, 20);
  });

  it("shows skeletons while loading and the empty state when there is nothing", () => {
    const { rerender } = render(
      <EventCardList
        events={[]}
        total={0}
        loading
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
        onPageChange={() => {}}
      />,
    );
    expect(document.querySelectorAll(".ant-skeleton").length).toBeGreaterThan(0);
    expect(screen.queryByText("No events.")).not.toBeInTheDocument();

    rerender(
      <EventCardList
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        onOpen={() => {}}
        onDelete={() => {}}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByText("No events.")).toBeInTheDocument();

    rerender(
      <EventCardList
        events={[]}
        total={0}
        loading={false}
        filters={emptyFilters()}
        emptyText={<p>No events match the filters.</p>}
        onOpen={() => {}}
        onDelete={() => {}}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByText("No events match the filters.")).toBeInTheDocument();
  });
});
