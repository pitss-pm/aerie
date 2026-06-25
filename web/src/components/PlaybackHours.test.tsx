import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import PlaybackHours from "./PlaybackHours";
import { stubAntdEnvironment } from "../test/helpers";
import type { SummaryHour } from "../lib/playback";

const hours: SummaryHour[] = [
  { hour: "09", duration: 1800, motion: 3, events: 2, objects: 0 },
  { hour: "14", duration: 900, motion: 0, events: 0, objects: 1 },
];

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PlaybackHours", () => {
  it("renders 24 hours with labels and activity details", () => {
    render(<PlaybackHours hours={hours} selectedHour={null} onPick={vi.fn()} />);

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(24);
    expect(screen.getByRole("button", { name: "09:00 – 10:00: 30m 0s recorded, 3 motion, 2 events" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "14:00 – 15:00: 15m 0s recorded" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "10:00 – 11:00: no recordings" })).toBeInTheDocument();
    for (const label of ["00:00", "06:00", "12:00", "18:00", "24:00"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
  });

  it("picks an hour and marks the selected hour", () => {
    const onPick = vi.fn();
    render(<PlaybackHours hours={hours} selectedHour={9} onPick={onPick} />);

    const nine = screen.getByRole("button", { name: "09:00 – 10:00: 30m 0s recorded, 3 motion, 2 events" });
    expect(nine).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "10:00 – 11:00: no recordings" }));
    expect(onPick).toHaveBeenCalledWith(10);
  });
});
