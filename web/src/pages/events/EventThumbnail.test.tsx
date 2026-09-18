import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventThumbnail from "./EventThumbnail";
import type { EventRow } from "./useEvents";
import { stubAntdEnvironment } from "../../test/helpers";

const event: EventRow = {
  id: "ev-1",
  camera: "front",
  label: "person",
  sub_label: "adult",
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
  it("shows the thumbnail with label, score, relative time and clip overlays and opens the event", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<EventThumbnail event={event} onOpen={onOpen} />);

    const img = document.querySelector("img")!;
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute("src", "/api/events/ev-1/thumbnail.jpg");
    expect(screen.getByText("clip")).toBeInTheDocument();
    expect(screen.getByText("person · adult")).toBeInTheDocument();
    expect(screen.getByText("92%")).toBeInTheDocument();
    expect(screen.getByText(/ago|just now|2023/)).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Open person event on front" });
    await user.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("shows the event metadata in a tooltip on hover", async () => {
    const user = userEvent.setup();
    render(<EventThumbnail event={event} onOpen={() => {}} ui={{ time_format: "24hour", timezone: "UTC" }} />);
    const button = screen.getByRole("button", { name: "Open person event on front" });
    await user.hover(button);
    const tip = await waitFor(() => {
      const el = screen.getByTestId("event-thumbnail-tooltip");
      expect(el).toBeInTheDocument();
      return el;
    });
    expect(tip).toHaveTextContent("front · person (adult)");
    expect(tip).toHaveTextContent("22:13:20");
    expect(tip).toHaveTextContent("Top score 92%");
  });

  it("previews a clip on hover and falls back to the snapshot when it cannot play", async () => {
    const user = userEvent.setup();
    render(<EventThumbnail event={event} onOpen={() => {}} />);
    const button = screen.getByRole("button", { name: "Open person event on front" });
    await user.hover(button);
    await waitFor(() => {
      // jsdom has no MSE, so the preview falls back to the snapshot.
      expect(document.querySelector('[data-hover-preview="poster"]')).not.toBeNull();
    });
    await user.unhover(button);
    expect(document.querySelector('[data-hover-preview="poster"]')).toBeNull();
  });

  it("does not start a preview for an event without a clip", async () => {
    const user = userEvent.setup();
    render(<EventThumbnail event={{ ...event, has_clip: false }} onOpen={() => {}} />);
    const button = screen.getByRole("button", { name: "Open person event on front" });
    await user.hover(button);
    expect(document.querySelector("[data-hover-preview]")).toBeNull();
    expect(screen.queryByText("clip")).not.toBeInTheDocument();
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
