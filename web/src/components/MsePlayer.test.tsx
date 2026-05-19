import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import MsePlayer from "./MsePlayer";
import { stubAntdEnvironment } from "../test/helpers";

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

  it("does not connect while paused and reconnects when resumed", () => {
    const { rerender } = render(<MsePlayer camera="front" paused />);
    expect(FakeWebSocket.instances).toHaveLength(0);

    rerender(<MsePlayer camera="front" paused={false} />);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const first = FakeWebSocket.instances[0];
    expect(first.closed).toBe(false);

    rerender(<MsePlayer camera="front" paused />);
    expect(first.closed).toBe(true);

    rerender(<MsePlayer camera="front" paused={false} />);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1].closed).toBe(false);
  });

  it("opens a fresh stream when reloadKey changes", () => {
    const { rerender } = render(<MsePlayer camera="front" reloadKey={0} />);
    const first = FakeWebSocket.instances[0];

    rerender(<MsePlayer camera="front" reloadKey={1} />);

    expect(first.closed).toBe(true);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1].closed).toBe(false);
  });

  it("reports connecting, errors and reconnecting to onState", () => {
    const onState = vi.fn();
    const { unmount } = render(<MsePlayer camera="front" onState={onState} />);

    expect(onState).toHaveBeenCalledWith("connecting");
    const ws = FakeWebSocket.instances[0];
    ws.onmessage?.({ data: JSON.stringify({ type: "error", value: "no video yet" }) } as MessageEvent);
    expect(onState).toHaveBeenCalledWith("error", "no video yet");
    ws.onclose?.();
    expect(onState).toHaveBeenCalledWith("reconnecting");
    unmount();
  });

  it("reports live once the media source opens", () => {
    stubAntdEnvironment();
    const onState = vi.fn();
    const listeners: Array<() => void> = [];
    class FakeBuffer {
      updating = false;
      addEventListener() {}
      appendBuffer() {}
      remove() {}
    }
    class FakeMediaSource {
      addEventListener(type: string, cb: () => void) {
        if (type === "sourceopen") listeners.push(cb);
      }
      addSourceBuffer() {
        return new FakeBuffer();
      }
    }
    vi.stubGlobal("MediaSource", FakeMediaSource);
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:media") });
    const { container } = render(<MsePlayer camera="front" onState={onState} />);

    const ws = FakeWebSocket.instances[0];
    ws.onmessage?.({ data: JSON.stringify({ type: "mse", value: 'video/mp4; codecs="avc1.42c01f"' }) } as MessageEvent);
    listeners.forEach((cb) => cb());

    expect(onState).toHaveBeenCalledWith("live");
    expect(container.querySelector("video")?.src).toBe("blob:media");
  });

  it("follows the muted prop", () => {
    const { container, rerender } = render(<MsePlayer camera="front" />);
    const video = container.querySelector("video")!;
    expect(video.muted).toBe(true);

    rerender(<MsePlayer camera="front" muted={false} />);
    expect(video.muted).toBe(false);
  });
});
