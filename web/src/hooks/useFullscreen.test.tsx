import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useFullscreen } from "./useFullscreen";
import { stubFullscreen } from "../test/live";

function Harness({ f11 = true }: { f11?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { fullscreen, toggle, error, supportsFullScreen } = useFullscreen(ref, { f11 });
  return (
    <div ref={ref} data-testid="stage">
      <input aria-label="name" />
      <button onClick={toggle}>Toggle</button>
      <span data-testid="state">{fullscreen ? "on" : "off"}</span>
      <span data-testid="error">{error ?? ""}</span>
      <span data-testid="supported">{supportsFullScreen ? "yes" : "no"}</span>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
  delete (document as unknown as { webkitFullscreenElement?: unknown }).webkitFullscreenElement;
  delete (document as unknown as { webkitExitFullscreen?: unknown }).webkitExitFullscreen;
  delete (HTMLElement.prototype as unknown as { requestFullscreen?: unknown }).requestFullscreen;
  delete (HTMLElement.prototype as unknown as { webkitRequestFullscreen?: unknown }).webkitRequestFullscreen;
  delete (document as unknown as { exitFullscreen?: unknown }).exitFullscreen;
  delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
});

describe("useFullscreen", () => {
  it("enters and exits fullscreen for its element", async () => {
    const fs = stubFullscreen();
    render(<Harness />);

    expect(screen.getByTestId("state")).toHaveTextContent("off");
    expect(screen.getByTestId("supported")).toHaveTextContent("yes");
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("on"));
    expect(fs.request).toHaveBeenCalledTimes(1);
    expect(fs.current()).toBe(screen.getByTestId("stage"));

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("off"));
    expect(fs.exit).toHaveBeenCalledTimes(1);
  });

  it("stays off when the browser refuses fullscreen and surfaces an error", async () => {
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      writable: true,
      value: vi.fn(() => Promise.reject(new Error("denied"))),
    });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, writable: true, value: vi.fn() });
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent("Fullscreen is not available"));
    expect(screen.getByTestId("state")).toHaveTextContent("off");
  });

  it("reports fullscreen as unsupported when the API is missing", () => {
    render(<Harness />);
    expect(screen.getByTestId("supported")).toHaveTextContent("no");
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(screen.getByTestId("error")).toHaveTextContent("Fullscreen is not available");
  });

  it("toggles with F11 and ignores F11 inside inputs", async () => {
    const fs = stubFullscreen();
    render(<Harness />);

    fireEvent.keyDown(screen.getByLabelText("name"), { key: "F11" });
    expect(fs.request).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "F11" });
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("on"));
    expect(fs.request).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "F11" });
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("off"));
    expect(fs.exit).toHaveBeenCalledTimes(1);
  });

  it("does not handle F11 when disabled", async () => {
    const fs = stubFullscreen();
    render(<Harness f11={false} />);
    fireEvent.keyDown(window, { key: "F11" });
    expect(fs.request).not.toHaveBeenCalled();
  });

  it("works with the webkit-prefixed fullscreen API", async () => {
    let current: Element | null = null;
    const request = vi.fn(function (this: HTMLElement) {
      current = this;
      document.dispatchEvent(new Event("webkitfullscreenchange"));
      return Promise.resolve();
    });
    const exit = vi.fn(() => {
      current = null;
      document.dispatchEvent(new Event("webkitfullscreenchange"));
      return Promise.resolve();
    });
    Object.defineProperty(document, "webkitFullscreenElement", { configurable: true, get: () => current });
    Object.defineProperty(HTMLElement.prototype, "webkitRequestFullscreen", { configurable: true, writable: true, value: request });
    Object.defineProperty(document, "webkitExitFullscreen", { configurable: true, writable: true, value: exit });

    render(<Harness />);
    expect(screen.getByTestId("supported")).toHaveTextContent("yes");
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("on"));
    expect(request).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("off"));
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("takes a screen wake lock while fullscreen and releases it on exit", async () => {
    stubFullscreen();
    const sentinel = { release: vi.fn(() => Promise.resolve()) };
    const request = vi.fn(() => Promise.resolve(sentinel));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    await waitFor(() => expect(sentinel.release).toHaveBeenCalled());
  });
});
