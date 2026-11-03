import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventDetailDrawer from "./EventDetailDrawer";
import type { EventRow } from "./useEvents";
import { clipVodUrl, dateTimeOf, playbackLink } from "./format";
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
  it("starts the clip on the seekable HLS VOD playlist when the browser can play it", () => {
    // jsdom has neither Media Source nor HLS; make it report HLS support so the
    // player keeps the seekable VOD video element.
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
    renderDrawer();

    const vod = document.querySelector('video[data-clip-player="vod"]') as HTMLVideoElement;
    expect(vod).not.toBeNull();
    expect(vod).toHaveAttribute("data-vod-src", clipVodUrl(person));
    expect(vod).toHaveAttribute("poster", "/api/events/ev-1/snapshot.jpg");
    expect(vod).toHaveAttribute("controls");
    expect(vod).toHaveAttribute("aria-label", "Clip of person event on front");
  });

  it("shows the snapshot, clip fallback, metadata and download links", async () => {
    renderDrawer();

    expect(screen.getAllByText("front").length).toBeGreaterThan(0);
    expect(screen.getAllByText("person").length).toBeGreaterThan(0);
    expect(screen.getAllByText("adult").length).toBeGreaterThan(0);
    expect(screen.getByText("1 / 3")).toBeInTheDocument();

    const snapshot = screen.getByAltText("Snapshot of person on front");
    expect(snapshot).toHaveAttribute("src", "/api/events/ev-1/snapshot.jpg");

    // jsdom has no MSE, so the player falls back to the download stream with
    // an honest warning instead of failing silently.
    await waitFor(() => {
      const fallback = document.querySelector('video[data-clip-player="fallback"]') as HTMLVideoElement;
      expect(fallback).not.toBeNull();
      expect(fallback).toHaveAttribute("src", "/api/events/ev-1/clip.mp4");
      expect(fallback).toHaveAttribute("poster", "/api/events/ev-1/snapshot.jpg");
      expect(fallback).toHaveAttribute("controls");
    });
    expect(screen.getByText("Seekable playback is not available for this clip.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try seekable playback/ })).toBeInTheDocument();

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
    expect(cellValue("Started")).toBe(dateTimeOf(person.start_time));
    expect(cellValue("Ended")).toBe(dateTimeOf(person.end_time!));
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

  it("shows an error when the fallback download stream cannot be played", async () => {
    renderDrawer();
    const fallback = (await waitFor(() => {
      const el = document.querySelector('video[data-clip-player="fallback"]');
      expect(el).not.toBeNull();
      return el!;
    })) as HTMLVideoElement;
    fireEvent.error(fallback);
    expect(await screen.findByText("The clip cannot be played")).toBeInTheDocument();
    expect(screen.getByText("The download stream could not be played.")).toBeInTheDocument();
  });

  it("copies the event link and links to Playback at the event start", async () => {
    const user = userEvent.setup();
    // userEvent.setup installs a clipboard stub; spy on the one it gives us.
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    renderDrawer();

    await user.click(screen.getByRole("button", { name: /Copy link/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(window.location.href));
    expect(await screen.findByText("Link copied")).toBeInTheDocument();

    const playback = screen.getByRole("link", { name: /Open in Playback/ });
    expect(playback).toHaveAttribute("href", playbackLink(person));
    expect(playback.getAttribute("href")).toContain("camera=front");
    expect(playback.getAttribute("href")).toContain("at=1699999996");
  });

  it("formats times with the configured time format and timezone", () => {
    const ui = { time_format: "24hour", timezone: "UTC", date_style: "short", time_style: "medium" };
    renderDrawer({ ui });
    expect(cellValue("Started")).toContain("22:13:20");
    expect(cellValue("Started")).toBe(dateTimeOf(person.start_time, ui));
    expect(cellValue("Ended")).toContain("22:14:25");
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

  it("stacks the clip fallback alert content and retry button on a narrow phone", async () => {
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
    renderDrawer();
    const warning = (await waitFor(() => {
      const el = document.querySelector(".ant-alert-warning");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    })) as HTMLElement;
    // The retry action lives in the description stack, not a side column
    // that squeezes the warning text into a narrow strip on phones.
    expect(warning.querySelector(".ant-alert-action")).toBeNull();
    const description = warning.querySelector(".ant-alert-description") as HTMLElement;
    expect(description).not.toBeNull();
    expect(within(description).getByRole("button", { name: /Try seekable playback/ })).toBeInTheDocument();
    expect(description.querySelector(".ant-flex")).not.toBeNull();
  });

  it("stacks the unreadable-event alert action under the message", () => {
    renderDrawer({ event: undefined, error: "Event not found." });
    const alert = document.querySelector(".ant-alert-error") as HTMLElement;
    expect(alert).not.toBeNull();
    expect(alert.querySelector(".ant-alert-action")).toBeNull();
    expect(within(alert).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});
