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

  it("shows a fallback when the still cannot be loaded and says it will retry", () => {
    const { container } = render(<StillPreview camera="front" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.textContent).toContain("No still frame available");
    expect(container.textContent).toContain("Retrying automatically");
    expect(container.querySelector("img")).toBeNull();
  });

  it("retries a failed still on the next refresh tick and clears the fallback on recovery", () => {
    vi.useFakeTimers();
    const { container } = render(<StillPreview camera="front" refreshMs={1000} />);
    const first = container.querySelector("img")!;
    fireEvent.error(first);
    expect(container.textContent).toContain("No still frame available");
    expect(container.querySelector("img")).toBeNull();

    act(() => vi.advanceTimersByTime(1000));
    const retry = container.querySelector("img");
    expect(retry).not.toBeNull();
    expect(retry!.getAttribute("src")).not.toBe(first.getAttribute("src"));

    // A second failure still clears on the following tick instead of
    // staying stuck on "No still frame available".
    fireEvent.error(retry!);
    expect(container.textContent).toContain("No still frame available");
    act(() => vi.advanceTimersByTime(1000));
    const recovered = container.querySelector("img");
    expect(recovered).not.toBeNull();
    expect(recovered!.getAttribute("src")).not.toBe(retry!.getAttribute("src"));
    fireEvent.load(recovered!);
    expect(container.textContent).not.toContain("No still frame available");
    expect(container.querySelector("img")).toBe(recovered);
  });

  it("refreshes immediately when it becomes active again and recovers from failure", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<StillPreview camera="front" refreshMs={30000} active={false} />);
    const first = container.querySelector("img")!.getAttribute("src");
    act(() => vi.advanceTimersByTime(60000));
    expect(container.querySelector("img")!.getAttribute("src")).toBe(first);

    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("Refresh paused");

    rerender(<StillPreview camera="front" refreshMs={30000} active />);
    const next = container.querySelector("img");
    expect(next).not.toBeNull();
    expect(next!.getAttribute("src")).not.toBe(first);
    expect(container.textContent).not.toContain("No still frame available");
  });
});
