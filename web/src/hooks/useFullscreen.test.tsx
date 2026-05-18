import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useFullscreen } from "./useFullscreen";
import { stubFullscreen } from "../test/live";

function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  const { fullscreen, toggle } = useFullscreen(ref);
  return (
    <div ref={ref} data-testid="stage">
      <button onClick={toggle}>Toggle</button>
      <span data-testid="state">{fullscreen ? "on" : "off"}</span>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
  delete (HTMLElement.prototype as unknown as { requestFullscreen?: unknown }).requestFullscreen;
  delete (document as unknown as { exitFullscreen?: unknown }).exitFullscreen;
});

describe("useFullscreen", () => {
  it("enters and exits fullscreen for its element", async () => {
    const fs = stubFullscreen();
    render(<Harness />);

    expect(screen.getByTestId("state")).toHaveTextContent("off");
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("on"));
    expect(fs.request).toHaveBeenCalledTimes(1);
    expect(fs.current()).toBe(screen.getByTestId("stage"));

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("off"));
    expect(fs.exit).toHaveBeenCalledTimes(1);
  });

  it("stays off when the browser refuses fullscreen", async () => {
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      writable: true,
      value: vi.fn(() => Promise.reject(new Error("denied"))),
    });
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await Promise.resolve();
    expect(screen.getByTestId("state")).toHaveTextContent("off");
  });
});
