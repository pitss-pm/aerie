import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventThumbnail from "./EventThumbnail";
import type { EventRow } from "./useEvents";
import { stubAntdEnvironment } from "../../test/helpers";

const event: EventRow = {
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

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EventThumbnail", () => {
  it("shows the thumbnail with a clip badge and opens the event", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<EventThumbnail event={event} onOpen={onOpen} />);

    const img = document.querySelector("img")!;
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute("src", "/api/events/ev-1/thumbnail.jpg");
    expect(screen.getByText("clip")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Open person event on front" });
    await user.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("falls back to a camera icon when no picture was kept", () => {
    render(<EventThumbnail event={{ ...event, has_snapshot: false, has_clip: false }} onOpen={() => {}} />);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.queryByText("clip")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open person event on front" })).toBeInTheDocument();
  });

  it("falls back to the icon when the thumbnail fails to load", () => {
    render(<EventThumbnail event={event} onOpen={() => {}} fluid />);
    const img = document.querySelector("img")!;
    expect(img).not.toBeNull();
    fireEvent.error(img);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByRole("button", { name: "Open person event on front" })).toBeInTheDocument();
  });
});
