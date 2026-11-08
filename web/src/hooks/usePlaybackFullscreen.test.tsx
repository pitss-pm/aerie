import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { usePlaybackFullscreen } from "./usePlaybackFullscreen";

function Harness() {
  const target = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const fs = usePlaybackFullscreen(target, { dialogRef: dialog, returnFocusRef: toggle });
  return (
    <div>
      <button type="button" ref={toggle} onClick={fs.toggle}>
        {fs.expanded ? "Collapse" : "Expand"}
      </button>
      <span data-testid="expanded">{String(fs.expanded)}</span>
      <span data-testid="browser">{String(fs.browserFullscreen)}</span>
      <div ref={target} data-testid="target">
        {fs.expanded && (
          <div ref={dialog} role="dialog" aria-modal="true" tabIndex={-1} data-testid="dialog">
            <button type="button">First</button>
            <button type="button">Last</button>
          </div>
        )}
      </div>
    </div>
  );
}

const proto = HTMLElement.prototype as HTMLElement & {
  requestFullscreen?: unknown;
  webkitRequestFullscreen?: unknown;
};
const doc = document as Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: unknown;
};
const hadRequest = Object.getOwnPropertyDescriptor(proto, "requestFullscreen");
const hadWebkitRequest = Object.getOwnPropertyDescriptor(proto, "webkitRequestFullscreen");
const hadExit = Object.getOwnPropertyDescriptor(document, "exitFullscreen");
const hadWebkitExit = Object.getOwnPropertyDescriptor(doc, "webkitExitFullscreen");
const hadWebkitElement = Object.getOwnPropertyDescriptor(doc, "webkitFullscreenElement");

function restore(prop: object, name: string, desc?: PropertyDescriptor) {
  if (desc) Object.defineProperty(prop, name, desc);
  else delete (prop as Record<string, unknown>)[name];
}

afterEach(() => {
  cleanup();
  restore(proto, "requestFullscreen", hadRequest);
  restore(proto, "webkitRequestFullscreen", hadWebkitRequest);
  restore(document, "exitFullscreen", hadExit);
  restore(doc, "webkitExitFullscreen", hadWebkitExit);
  restore(doc, "webkitFullscreenElement", hadWebkitElement);
  delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
  document.body.style.overflow = "";
});

describe("usePlaybackFullscreen", () => {
  it("falls back to an overlay when the Fullscreen API is missing", () => {
    render(<Harness />);
    const toggle = screen.getByRole("button", { name: "Expand" });
    toggle.focus();

    fireEvent.click(toggle);
    expect(screen.getByTestId("expanded")).toHaveTextContent("true");
    expect(screen.getByTestId("browser")).toHaveTextContent("false");
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(screen.getByTestId("dialog"));

    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(toggle);
  });

  it("requests browser fullscreen when available and follows fullscreenchange", async () => {
    const request = vi.fn(function (this: HTMLElement) {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: this });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    const exit = vi.fn(() => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    Object.defineProperty(proto, "requestFullscreen", { configurable: true, writable: true, value: request });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, writable: true, value: exit });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("expanded")).toHaveTextContent("true");
    expect(screen.getByTestId("browser")).toHaveTextContent("true");

    // Escape in browser fullscreen leaves fullscreen: the change event closes the player.
    await act(async () => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");
    expect(screen.getByTestId("browser")).toHaveTextContent("false");
    expect(document.body.style.overflow).toBe("");

    // Opening again and collapsing exits browser fullscreen.
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    expect(exit).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");
  });

  it("keeps the overlay when the fullscreen request is refused", async () => {
    Object.defineProperty(proto, "requestFullscreen", {
      configurable: true,
      writable: true,
      value: vi.fn(() => Promise.reject(new Error("not allowed"))),
    });
    render(<Harness />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    });
    expect(screen.getByTestId("expanded")).toHaveTextContent("true");
    expect(screen.getByTestId("browser")).toHaveTextContent("false");
  });

  it("uses vendor-prefixed fullscreen APIs", async () => {
    const request = vi.fn(function (this: HTMLElement) {
      doc.webkitFullscreenElement = this;
      document.dispatchEvent(new Event("webkitfullscreenchange"));
      return Promise.resolve();
    });
    const exit = vi.fn(() => {
      doc.webkitFullscreenElement = null;
      document.dispatchEvent(new Event("webkitfullscreenchange"));
      return Promise.resolve();
    });
    Object.defineProperty(proto, "webkitRequestFullscreen", { configurable: true, writable: true, value: request });
    Object.defineProperty(doc, "webkitExitFullscreen", { configurable: true, writable: true, value: exit });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("browser")).toHaveTextContent("true");

    await act(async () => {
      doc.webkitFullscreenElement = null;
      document.dispatchEvent(new Event("webkitfullscreenchange"));
    });
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");
  });

  it("traps Tab inside the expanded dialog", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    const dialog = screen.getByTestId("dialog");

    last.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    first.focus();
    const shiftTab = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    // Focus outside the dialog is pulled back in.
    screen.getByRole("button", { name: "Collapse" }).focus();
    dialog.focus();
    const outsideTab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.dispatchEvent(outsideTab);
    expect(document.activeElement).toBe(first);
  });

  it("stays closed when collapsed while a fullscreen request is still pending", async () => {
    let finish: (() => void) | undefined;
    const request = vi.fn(function (this: HTMLElement) {
      return new Promise<void>((resolve) => {
        finish = () => {
          Object.defineProperty(document, "fullscreenElement", { configurable: true, value: this });
          document.dispatchEvent(new Event("fullscreenchange"));
          resolve();
        };
      });
    });
    const exit = vi.fn(() => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    Object.defineProperty(proto, "requestFullscreen", { configurable: true, writable: true, value: request });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, writable: true, value: exit });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(screen.getByTestId("expanded")).toHaveTextContent("true");
    // Escape/collapse before the browser confirms fullscreen.
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");

    await act(async () => {
      finish?.();
    });
    // The late fullscreenchange must not reopen the player; it leaves fullscreen.
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("holds a screen wake lock while expanded and releases it on exit", async () => {
    const sentinel = { release: vi.fn(() => Promise.resolve()) };
    const request = vi.fn(() => Promise.resolve(sentinel));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    render(<Harness />);
    expect(request).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
    expect(sentinel.release).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    await waitFor(() => expect(sentinel.release).toHaveBeenCalled());
  });

  it("toggles fullscreen with F11 like the shell and ignores F11 while typing", () => {
    render(<Harness />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "F11" });
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");
    input.remove();

    fireEvent.keyDown(window, { key: "F11" });
    expect(screen.getByTestId("expanded")).toHaveTextContent("true");
    fireEvent.keyDown(window, { key: "F11" });
    expect(screen.getByTestId("expanded")).toHaveTextContent("false");
  });
});
