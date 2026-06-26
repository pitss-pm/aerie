import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventDetailDrawer from "./EventDetailDrawer";
import type { EventRow } from "./useEvents";
import { stubAntdEnvironment } from "../../test/helpers";
import { clock } from "../../lib/format";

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
  box: [10, 20, 110, 140],
  zones: ["porch"],
  entered_zones: ["porch", "driveway"],
  has_clip: true,
  has_snapshot: true,
};

function cellValue(label: string): string {
  const labelEl = [...document.querySelectorAll(".ant-descriptions-item-label")].find((el) => el.textContent === label);
  if (!labelEl) throw new Error(`no description row ${label}`);
  return labelEl.nextElementSibling?.textContent ?? "";
}

function renderDrawer(over: Partial<ComponentProps<typeof EventDetailDrawer>> = {}) {
  const props: ComponentProps<typeof EventDetailDrawer> = {
    open: true,
    event: person,
    position: { index: 0, total: 3 },
    hasPrev: false,
    hasNext: true,
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onClose: vi.fn(),
    onDelete: vi.fn().mockResolvedValue(undefined),
    deleting: false,
    onClearActionError: vi.fn(),
    ...over,
  };
  return { props, ...render(<EventDetailDrawer {...props} />) };
}

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EventDetailDrawer", () => {
  it("shows the snapshot, clip, metadata and download links", () => {
    renderDrawer();

    expect(screen.getAllByText("front").length).toBeGreaterThan(0);
    expect(screen.getAllByText("person").length).toBeGreaterThan(0);
    expect(screen.getAllByText("adult").length).toBeGreaterThan(0);
    expect(screen.getByText("1 / 3")).toBeInTheDocument();

    const snapshot = screen.getByAltText("Snapshot of person on front");
    expect(snapshot).toHaveAttribute("src", "/api/events/ev-1/snapshot.jpg");

    const video = document.querySelector("video")!;
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("src", "/api/events/ev-1/clip.mp4");
    expect(video).toHaveAttribute("poster", "/api/events/ev-1/snapshot.jpg");
    expect(video).toHaveAttribute("controls");

    const snapLink = screen.getByRole("link", { name: /Download snapshot/ });
    expect(snapLink).toHaveAttribute("href", "/api/events/ev-1/snapshot.jpg");
    expect(snapLink).toHaveAttribute("download", "event-ev-1-snapshot.jpg");
    const clipLink = screen.getByRole("link", { name: /Download clip/ });
    expect(clipLink).toHaveAttribute("href", "/api/events/ev-1/clip.mp4");
    expect(clipLink).toHaveAttribute("download", "event-ev-1-clip.mp4");

    expect(cellValue("Camera")).toBe("front");
    expect(cellValue("Label")).toContain("person");
    expect(cellValue("Sub-label")).toBe("adult");
    expect(cellValue("State")).toBe("Ended");
    expect(cellValue("Started")).toBe(clock(person.start_time));
    expect(cellValue("Ended")).toBe(clock(person.end_time!));
    expect(cellValue("Duration")).toBe("1m 5s");
    expect(cellValue("Top score")).toBe("92%");
    expect(cellValue("Score")).toBe("80%");
    expect(cellValue("Movement")).toBe("Moving");
    expect(cellValue("Zones entered")).toContain("porch");
    expect(cellValue("Zones entered")).toContain("driveway");
    expect(cellValue("Zones now")).toBe("porch");
    expect(cellValue("Box")).toContain("10, 20, 110, 140");
    expect(cellValue("Box")).toContain("100 × 120 px");
    expect(cellValue("Clip")).toBe("kept");
    expect(cellValue("Snapshot")).toBe("kept");
    expect(cellValue("Event ID")).toBe("ev-1");
  });

  it("handles an ongoing event with no clip or snapshot", () => {
    renderDrawer({
      event: {
        ...person,
        end_time: null,
        sub_label: null,
        stationary: true,
        zones: [],
        entered_zones: [],
        has_clip: false,
        has_snapshot: false,
      },
    });

    expect(screen.getByText("No snapshot was kept for this event.")).toBeInTheDocument();
    expect(screen.getByText("No clip was kept for this event.")).toBeInTheDocument();
    expect(document.querySelector("video")).toBeNull();
    expect(screen.queryByRole("link", { name: /Download snapshot/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Download clip/ })).not.toBeInTheDocument();
    expect(cellValue("Sub-label")).toBe("None");
    expect(cellValue("State")).toBe("Ongoing");
    expect(cellValue("Ended")).toBe("Not yet");
    expect(cellValue("Duration")).toBe("Still going");
    expect(cellValue("Movement")).toBe("Stationary");
    expect(cellValue("Zones entered")).toBe("None");
    expect(cellValue("Zones now")).toBe("None");
    expect(cellValue("Clip")).toBe("none");
    expect(cellValue("Snapshot")).toBe("none");
  });

  it("falls back to the placeholder when the snapshot cannot load", () => {
    renderDrawer();
    fireEvent.error(screen.getByAltText("Snapshot of person on front"));
    expect(screen.getByText("No snapshot was kept for this event.")).toBeInTheDocument();
  });

  it("steps to the previous and next events", async () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const user = userEvent.setup();
    renderDrawer({ hasPrev: true, hasNext: true, onPrev, onNext, position: { index: 1, total: 3 } });

    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous event" }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Next event" }));
    expect(onNext).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(onPrev).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onNext).toHaveBeenCalledTimes(2);

    // Typing in an input does not navigate.
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(onNext).toHaveBeenCalledTimes(2);
    input.remove();
  });

  it("disables navigation at the ends of the list", () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    renderDrawer({ hasPrev: false, hasNext: false, onPrev, onNext, position: { index: 0, total: 1 } });

    expect(screen.getByRole("button", { name: "Previous event" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next event" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onPrev).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("confirms before deleting the event", async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderDrawer({ onDelete });

    await user.click(screen.getByRole("button", { name: /Delete event/ }));
    expect(await screen.findByText("Delete this event?")).toBeInTheDocument();
    expect(screen.getByText("Its recordings stay.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(person));
  });

  it("shows and clears a delete failure", async () => {
    const onClearActionError = vi.fn();
    const user = userEvent.setup();
    renderDrawer({ actionError: "the node said no", onClearActionError });

    expect(screen.getByText("The event could not be deleted")).toBeInTheDocument();
    expect(screen.getByText("the node said no")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "close" }));
    expect(onClearActionError).toHaveBeenCalledTimes(1);
  });

  it("shows a skeleton while loading and an error when the event cannot be read", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <EventDetailDrawer
        open
        loading
        hasPrev={false}
        hasNext={false}
        onPrev={() => {}}
        onNext={() => {}}
        onClose={onClose}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        deleting={false}
        onClearActionError={() => {}}
      />,
    );
    expect(document.querySelectorAll(".ant-skeleton").length).toBeGreaterThan(0);
    expect(screen.getByText("Event")).toBeInTheDocument();

    rerender(
      <EventDetailDrawer
        open
        error="Event not found."
        hasPrev={false}
        hasNext={false}
        onPrev={() => {}}
        onNext={() => {}}
        onClose={onClose}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        deleting={false}
        onClearActionError={() => {}}
      />,
    );
    expect(screen.getByText("The event cannot be read")).toBeInTheDocument();
    expect(screen.getByText("Event not found.")).toBeInTheDocument();
  });

  it("marks the delete button as loading while a delete runs", () => {
    renderDrawer({ deleting: true });
    expect(screen.getByRole("button", { name: /Delete event/ })).toHaveClass("ant-btn-loading");
  });
});
