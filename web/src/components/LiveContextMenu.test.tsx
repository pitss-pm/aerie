import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import LiveContextMenu from "./LiveContextMenu";
import type { LiveCamera } from "../lib/live";
import { stubAntdEnvironment } from "../test/helpers";

const camera: LiveCamera = { name: "front_yard", running_here: true };

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function openMenu(here: boolean, props: Partial<Parameters<typeof LiveContextMenu>[0]> = {}) {
  const handlers = {
    onOpenChange: vi.fn(),
    onToggleStats: vi.fn(),
    onReload: vi.fn(),
    onSnapshot: vi.fn(),
    onExpand: vi.fn(),
  };
  render(
    <LiveContextMenu camera={camera} here={here} showStats={false} open {...handlers} {...props}>
      <div>tile</div>
    </LiveContextMenu>,
  );
  return handlers;
}

describe("LiveContextMenu", () => {
  it("shows the prettified camera name and the working actions for a local camera", () => {
    const handlers = openMenu(true);
    expect(screen.getByText("Front Yard")).toBeInTheDocument();
    expect(screen.getByText("Show stream stats")).toBeInTheDocument();
    expect(screen.getByText("Reload stream")).toBeInTheDocument();
    expect(screen.getByText("Snapshot")).toBeInTheDocument();
    expect(screen.getByText("Expand")).toBeInTheDocument();
    expect(screen.queryByText("Disable Camera")).toBeNull();
    expect(screen.queryByText("Debug View")).toBeNull();

    fireEvent.click(screen.getByText("Show stream stats"));
    expect(handlers.onToggleStats).toHaveBeenCalledTimes(1);
    expect(handlers.onOpenChange).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByText("Reload stream"));
    expect(handlers.onReload).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Snapshot"));
    expect(handlers.onSnapshot).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Expand"));
    expect(handlers.onExpand).toHaveBeenCalledTimes(1);
  });

  it("labels the stats item as Hide when stats are open", () => {
    openMenu(true, { showStats: true });
    expect(screen.getByText("Hide stream stats")).toBeInTheDocument();
  });

  it("only offers Expand for cameras that do not run here", () => {
    const handlers = openMenu(false);
    expect(screen.getByText("Front Yard")).toBeInTheDocument();
    expect(screen.getByText("Expand")).toBeInTheDocument();
    expect(screen.queryByText("Show stream stats")).toBeNull();
    expect(screen.queryByText("Reload stream")).toBeNull();
    expect(screen.queryByText("Snapshot")).toBeNull();

    fireEvent.click(screen.getByText("Expand"));
    expect(handlers.onExpand).toHaveBeenCalledTimes(1);
  });
});
