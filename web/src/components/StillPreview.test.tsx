import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import StillPreview from "./StillPreview";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("StillPreview", () => {
  it("shows the camera's latest still with a cache-busting timestamp", () => {
    const { container } = render(<StillPreview camera="front_yard" />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toMatch(/^\/api\/cameras\/front_yard\/latest\.jpg\?t=\d+$/);
    expect(img).toHaveAttribute("alt", "Front Yard latest frame");
  });

  it("refreshes the still while active and stops when hidden", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<StillPreview camera="front" refreshMs={1000} />);
    const first = container.querySelector("img")!.getAttribute("src");

    act(() => vi.advanceTimersByTime(500));
    act(() => vi.advanceTimersByTime(600));
    const second = container.querySelector("img")!.getAttribute("src");
    expect(second).not.toBe(first);

    rerender(<StillPreview camera="front" refreshMs={1000} active={false} />);
    act(() => vi.advanceTimersByTime(5000));
    expect(container.querySelector("img")!.getAttribute("src")).toBe(second);
  });

  it("shows a fallback when the still cannot be loaded", () => {
    const { container } = render(<StillPreview camera="front" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.textContent).toContain("No still frame available");
    expect(container.querySelector("img")).toBeNull();
  });
});
