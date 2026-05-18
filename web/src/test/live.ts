// Test doubles shared by the Live page's component tests.
import { vi } from "vitest";

// FakeWebSocket records the connections MSE players open without a network.
export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  binaryType = "";
  closed = false;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
  }
}

export function blobResponse() {
  return {
    status: 200,
    ok: true,
    statusText: "OK",
    blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }),
  } as unknown as Response;
}

// stubDownloads gives URL blob helpers and captures link clicks.
export function stubDownloads() {
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:snapshot") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  return vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
}

// stubFullscreen installs a minimal Fullscreen API and returns its mocks.
export function stubFullscreen() {
  let current: Element | null = null;
  const request = vi.fn(function (this: HTMLElement) {
    current = this;
    document.dispatchEvent(new Event("fullscreenchange"));
    return Promise.resolve();
  });
  const exit = vi.fn(() => {
    current = null;
    document.dispatchEvent(new Event("fullscreenchange"));
    return Promise.resolve();
  });
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => current });
  Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { configurable: true, writable: true, value: request });
  Object.defineProperty(document, "exitFullscreen", { configurable: true, writable: true, value: exit });
  return { request, exit, current: () => current };
}
