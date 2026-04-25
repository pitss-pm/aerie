import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import MsePlayer from "./MsePlayer";

// FakeWebSocket records the connections the player opens.
class FakeWebSocket {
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

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MsePlayer", () => {
  it("connects to the camera's MSE websocket", () => {
    render(<MsePlayer camera="front yard" />);

    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/live/mse/api/ws?src=" +
        encodeURIComponent("front yard"),
    );
    expect(ws.binaryType).toBe("arraybuffer");
  });

  it("asks for the codecs it can play once open", () => {
    render(<MsePlayer camera="front" />);

    FakeWebSocket.instances[0].onopen?.();
    expect(FakeWebSocket.instances[0].sent).toEqual([JSON.stringify({ type: "mse", value: "avc1,hvc1" })]);
  });

  it("closes the websocket on unmount", () => {
    const { unmount } = render(<MsePlayer camera="front" />);

    const ws = FakeWebSocket.instances[0];
    expect(ws.closed).toBe(false);
    unmount();
    expect(ws.closed).toBe(true);
  });
});
