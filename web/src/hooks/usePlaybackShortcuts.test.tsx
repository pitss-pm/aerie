import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { usePlaybackShortcuts, type PlaybackShortcutHandlers } from "./usePlaybackShortcuts";

function Harness(props: PlaybackShortcutHandlers) {
  usePlaybackShortcuts(props);
  return (
    <div>
      <button type="button">Player button</button>
      <input aria-label="Range input" />
      <textarea aria-label="Notes" />
      <select aria-label="Choice">
        <option>one</option>
      </select>
      <div contentEditable suppressContentEditableWarning aria-label="Editable">
        text
      </div>
      <div role="slider" aria-label="Recording timeline" tabIndex={0}>
        <span data-testid="timeline-child">child</span>
      </div>
      <div role="dialog" aria-label="Picker dialog">
        <button type="button">Dialog button</button>
      </div>
      <div role="dialog" data-playback-player aria-label="Fullscreen player" tabIndex={-1}>
        <button type="button">Exit fullscreen</button>
      </div>
    </div>
  );
}

function handlers(overrides: Partial<PlaybackShortcutHandlers> = {}): PlaybackShortcutHandlers {
  return {
    enabled: true,
    onTogglePlay: vi.fn(),
    onSeek: vi.fn(),
    onToggleMute: vi.fn(),
    onToggleFullscreen: vi.fn(),
    onEscape: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe("usePlaybackShortcuts", () => {
  it("binds Space/K, arrows, M, F and Escape", () => {
    const h = handlers();
    render(<Harness {...h} />);

    fireEvent.keyDown(document.body, { key: " " });
    fireEvent.keyDown(document.body, { key: "k" });
    expect(h.onTogglePlay).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(vi.mocked(h.onSeek!).mock.calls.map(([d]) => d)).toEqual([-10, 10, 1, -1]);

    fireEvent.keyDown(document.body, { key: "m" });
    fireEvent.keyDown(document.body, { key: "M" });
    expect(h.onToggleMute).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(document.body, { key: "f" });
    fireEvent.keyDown(document.body, { key: "F" });
    expect(h.onToggleFullscreen).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(h.onEscape).toHaveBeenCalledTimes(1);
  });

  it("prevents the page from scrolling or activating buttons", () => {
    const h = handlers();
    render(<Harness {...h} />);
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    document.body.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(true);
    const down = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    document.body.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("ignores repeats for toggles but not for seeking", () => {
    const h = handlers();
    render(<Harness {...h} />);
    fireEvent.keyDown(document.body, { key: " ", repeat: true });
    fireEvent.keyDown(document.body, { key: "m", repeat: true });
    fireEvent.keyDown(document.body, { key: "f", repeat: true });
    expect(h.onTogglePlay).not.toHaveBeenCalled();
    expect(h.onToggleMute).not.toHaveBeenCalled();
    expect(h.onToggleFullscreen).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "ArrowRight", repeat: true });
    fireEvent.keyDown(document.body, { key: "ArrowRight", repeat: true });
    expect(h.onSeek).toHaveBeenCalledTimes(2);
  });

  it("leaves typing, timeline keys, dialogs and modified keys alone", () => {
    const h = handlers();
    render(<Harness {...h} />);

    for (const el of [
      screen.getByLabelText("Range input"),
      screen.getByLabelText("Notes"),
      screen.getByLabelText("Choice"),
      screen.getByLabelText("Editable"),
      screen.getByRole("slider", { name: "Recording timeline" }),
      screen.getByTestId("timeline-child"),
      screen.getByText("Dialog button"),
    ]) {
      fireEvent.keyDown(el, { key: " " });
      fireEvent.keyDown(el, { key: "ArrowRight" });
      fireEvent.keyDown(el, { key: "m" });
      fireEvent.keyDown(el, { key: "f" });
    }
    expect(h.onTogglePlay).not.toHaveBeenCalled();
    expect(h.onSeek).not.toHaveBeenCalled();
    expect(h.onToggleMute).not.toHaveBeenCalled();
    expect(h.onToggleFullscreen).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(document.body, { key: "ArrowRight", metaKey: true });
    fireEvent.keyDown(document.body, { key: "m", altKey: true });
    expect(h.onSeek).not.toHaveBeenCalled();
    expect(h.onToggleMute).not.toHaveBeenCalled();

    // The player's own fullscreen dialog still gets shortcuts.
    fireEvent.keyDown(screen.getByText("Exit fullscreen"), { key: " " });
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Fullscreen player" }), { key: "ArrowLeft" });
    expect(h.onTogglePlay).toHaveBeenCalledTimes(1);
    expect(h.onSeek).toHaveBeenCalledWith(-10);
  });

  it("does nothing without a loaded clip, except fullscreen and Escape", () => {
    const h = handlers({ enabled: false });
    render(<Harness {...h} />);
    fireEvent.keyDown(document.body, { key: " " });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "m" });
    expect(h.onTogglePlay).not.toHaveBeenCalled();
    expect(h.onSeek).not.toHaveBeenCalled();
    expect(h.onToggleMute).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "f" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(h.onToggleFullscreen).toHaveBeenCalledTimes(1);
    expect(h.onEscape).toHaveBeenCalledTimes(1);
  });
});
