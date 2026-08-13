import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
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

type FakeBuffer = {
  updating: boolean;
  appended: Uint8Array[];
  removed: Array<[number, number]>;
  listeners: Record<string, Array<() => void>>;
  appendBuffer(chunk: Uint8Array): void;
  remove(start: number, end: number): void;
  addEventListener(type: string, cb: () => void): void;
  emit(type: string): void;
};

type FakeSource = {
  listeners: Record<string, Array<() => void>>;
  addSourceBuffer(mime: string): FakeBuffer;
  addEventListener(type: string, cb: () => void): void;
  emit(type: string): void;
};

// stubMediaSource installs a fake MediaSource (or ManagedMediaSource) and
// returns the instances it created so tests can open the source and buffers.
function stubMediaSource(options: { support?: (mime: string) => boolean; failAdd?: boolean } = {}) {
  const created: FakeSource[] = [];
  const buffers: FakeBuffer[] = [];
  class FakeMediaSource {
    listeners: Record<string, Array<() => void>> = {};
    constructor() {
      created.push(this as unknown as FakeSource);
    }
    static isTypeSupported(mime: string) {
      return options.support ? options.support(mime) : true;
    }
    addEventListener(type: string, cb: () => void) {
      (this.listeners[type] ??= []).push(cb);
    }
    emit(type: string) {
      [...(this.listeners[type] ?? [])].forEach((cb) => cb());
    }
    addSourceBuffer() {
      if (options.failAdd) throw new DOMException("Could not parse", "NotSupportedError");
      const buffer: FakeBuffer = {
        updating: false,
        appended: [],
        removed: [],
        listeners: {},
        appendBuffer(chunk: Uint8Array) {
          this.appended.push(chunk);
        },
        remove(start: number, end: number) {
          this.removed.push([start, end]);
        },
        addEventListener(type: string, cb: () => void) {
          (this.listeners[type] ??= []).push(cb);
        },
        emit(type: string) {
          [...(this.listeners[type] ?? [])].forEach((cb) => cb());
        },
      };
      buffers.push(buffer);
      return buffer;
    }
  }
  return { ctor: FakeMediaSource, created, buffers };
}

function stubObjectUrl(prefix = "blob:media") {
  let n = 0;
  const create = vi.fn(() => `${prefix}${++n > 1 ? n : ""}`);
  const revoke = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
  return { create, revoke };
}

function openStream(ws: FakeWebSocket, stub: ReturnType<typeof stubMediaSource>, mime = 'video/mp4; codecs="avc1.42c01f"') {
  ws.onopen?.();
  ws.onmessage?.({ data: JSON.stringify({ type: "mse", value: mime }) } as MessageEvent);
  stub.created[stub.created.length - 1]?.emit("sourceopen");
}

beforeEach(() => {
  stubAntdEnvironment();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MsePlayer", () => {
  it("connects to the camera's MSE websocket", () => {
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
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

  it("asks for negotiated codecs once open and drops codecs the browser rejects", () => {
    const stub = stubMediaSource({ support: (mime) => !mime.includes("hvc1") });
    vi.stubGlobal("MediaSource", stub.ctor);
    render(<MsePlayer camera="front" />);

    FakeWebSocket.instances[0].onopen?.();
    const hello = JSON.parse(FakeWebSocket.instances[0].sent[0]) as { type: string; value: string };
    expect(hello.type).toBe("mse");
    expect(hello.value).toContain("avc1");
    expect(hello.value).not.toContain("hvc1");
  });

  it("passes every codec when isTypeSupported is missing", () => {
    class NoSupport {
      addEventListener() {}
    }
    vi.stubGlobal("MediaSource", NoSupport);
    render(<MsePlayer camera="front" />);

    FakeWebSocket.instances[0].onopen?.();
    const hello = JSON.parse(FakeWebSocket.instances[0].sent[0]) as { value: string };
    expect(hello.value).toContain("avc1");
    expect(hello.value).toContain("hvc1");
  });

  it("reports an error instead of connecting when MSE does not exist", () => {
    vi.stubGlobal("MediaSource", undefined);
    vi.stubGlobal("ManagedMediaSource", undefined);
    vi.stubGlobal("WebKitMediaSource", undefined);
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    expect(onState).toHaveBeenCalledWith("error", "Live video is not supported in this browser");
    expect(onState).not.toHaveBeenCalledWith("connecting");
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("reports an error when no codec is supported", () => {
    const stub = stubMediaSource({ support: () => false });
    vi.stubGlobal("MediaSource", stub.ctor);
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    expect(onState).toHaveBeenCalledWith("error", "This browser cannot play the camera's video format");
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("uses ManagedMediaSource when the browser offers it", () => {
    const stub = stubMediaSource();
    vi.stubGlobal("ManagedMediaSource", stub.ctor);
    vi.stubGlobal("MediaSource", undefined);
    const { container } = render(<MsePlayer camera="front" />);

    const ws = FakeWebSocket.instances[0];
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify({ type: "mse", value: 'video/mp4; codecs="avc1.42c01f"' }) } as MessageEvent);
    expect(stub.created).toHaveLength(1);
    const video = container.querySelector("video") as HTMLVideoElement & { srcObject?: unknown };
    expect(video.srcObject).toBe(stub.created[0]);
    stub.created[0].emit("sourceopen");
    expect(stub.buffers).toHaveLength(1);
  });

  it("closes the websocket on unmount", () => {
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
    const { unmount } = render(<MsePlayer camera="front" />);

    const ws = FakeWebSocket.instances[0];
    expect(ws.closed).toBe(false);
    unmount();
    expect(ws.closed).toBe(true);
  });

  it("does not connect while paused and reconnects when resumed", () => {
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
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
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
    const { rerender } = render(<MsePlayer camera="front" reloadKey={0} />);
    const first = FakeWebSocket.instances[0];

    rerender(<MsePlayer camera="front" reloadKey={1} />);

    expect(first.closed).toBe(true);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1].closed).toBe(false);
  });

  it("reports connecting, fatal server errors and does not reconnect", () => {
    vi.useFakeTimers();
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    expect(onState).toHaveBeenCalledWith("connecting");
    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.onmessage?.({ data: JSON.stringify({ type: "error", value: "no video yet" }) } as MessageEvent);
    });
    expect(onState).toHaveBeenCalledWith("error", "no video yet");
    expect(ws.closed).toBe(true);

    act(() => {
      ws.onclose?.();
      vi.advanceTimersByTime(30000);
    });
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(onState).toHaveBeenLastCalledWith("error", "no video yet");
    expect(onState).not.toHaveBeenCalledWith("reconnecting");
  });

  it("reconnects on transport closes with bounded backoff", () => {
    vi.useFakeTimers();
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => FakeWebSocket.instances[0].onclose?.());
    expect(onState).toHaveBeenLastCalledWith("reconnecting");
    act(() => vi.advanceTimersByTime(1999));
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeWebSocket.instances).toHaveLength(2);

    act(() => FakeWebSocket.instances[1].onclose?.());
    act(() => vi.advanceTimersByTime(3999));
    expect(FakeWebSocket.instances).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeWebSocket.instances).toHaveLength(3);

    act(() => FakeWebSocket.instances[2].onclose?.());
    act(() => vi.advanceTimersByTime(7999));
    expect(FakeWebSocket.instances).toHaveLength(3);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeWebSocket.instances).toHaveLength(4);

    act(() => FakeWebSocket.instances[3].onclose?.());
    act(() => vi.advanceTimersByTime(9999));
    expect(FakeWebSocket.instances).toHaveLength(4);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeWebSocket.instances).toHaveLength(5);

    act(() => FakeWebSocket.instances[4].onclose?.());
    act(() => vi.advanceTimersByTime(10000));
    expect(FakeWebSocket.instances).toHaveLength(6);
  });

  it("waits for frames before reporting live", () => {
    const stub = stubMediaSource();
    vi.stubGlobal("MediaSource", stub.ctor);
    stubObjectUrl();
    const onState = vi.fn();
    const { container } = render(<MsePlayer camera="front" onState={onState} />);

    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.onopen?.();
      ws.onmessage?.({ data: JSON.stringify({ type: "mse", value: 'video/mp4; codecs="avc1.42c01f"' }) } as MessageEvent);
    });
    act(() => stub.created[0].emit("sourceopen"));
    expect(onState).not.toHaveBeenCalledWith("live");
    expect(container.querySelector("video")?.src).toBe("blob:media");

    const video = container.querySelector("video")!;
    act(() => {
      video.dispatchEvent(new Event("loadeddata"));
    });
    expect(onState).toHaveBeenCalledWith("live");
  });

  it("opens the source and reports live after the first append completes", () => {
    const stub = stubMediaSource();
    vi.stubGlobal("MediaSource", stub.ctor);
    stubObjectUrl();
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.onopen?.();
      ws.onmessage?.({ data: JSON.stringify({ type: "mse", value: 'video/mp4; codecs="avc1.42c01f"' }) } as MessageEvent);
    });
    act(() => stub.created[0].emit("sourceopen"));
    act(() => {
      ws.onmessage?.({ data: new Uint8Array([1, 2, 3]).buffer } as MessageEvent);
    });
    expect(stub.buffers[0].appended).toHaveLength(1);
    expect(onState).not.toHaveBeenCalledWith("live");
    act(() => stub.buffers[0].emit("updateend"));
    expect(onState).toHaveBeenCalledWith("live");
  });

  it("surfaces addSourceBuffer failures, closes the socket and drops the queue", () => {
    const stub = stubMediaSource({ failAdd: true });
    vi.stubGlobal("MediaSource", stub.ctor);
    stubObjectUrl();
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.onopen?.();
      ws.onmessage?.({ data: new Uint8Array([1, 2, 3]).buffer } as MessageEvent);
      ws.onmessage?.({ data: JSON.stringify({ type: "mse", value: 'video/mp4; codecs="avc1.42c01f"' }) } as MessageEvent);
    });
    act(() => stub.created[0].emit("sourceopen"));

    expect(onState).toHaveBeenCalledWith("error", "The browser cannot play this stream");
    expect(ws.closed).toBe(true);
    expect(stub.buffers).toHaveLength(0);
    // More chunks after the failure do not throw or get buffered.
    expect(() =>
      act(() => {
        ws.onmessage?.({ data: new Uint8Array([4]).buffer } as MessageEvent);
      }),
    ).not.toThrow();
  });

  it("ignores malformed messages and stays usable", () => {
    const stub = stubMediaSource();
    vi.stubGlobal("MediaSource", stub.ctor);
    stubObjectUrl();
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.onopen?.();
      ws.onmessage?.({ data: "{not json" } as MessageEvent);
      ws.onmessage?.({ data: JSON.stringify({ type: "mse", value: 'video/mp4; codecs="avc1.42c01f"' }) } as MessageEvent);
    });
    act(() => stub.created[0].emit("sourceopen"));
    act(() => {
      ws.onmessage?.({ data: new Uint8Array([1, 2]).buffer } as MessageEvent);
    });
    expect(stub.buffers[0].appended).toHaveLength(1);
    expect(onState).not.toHaveBeenCalledWith("error", expect.anything());
  });

  it("revokes the previous blob URL when reconnecting", () => {
    vi.useFakeTimers();
    const stub = stubMediaSource();
    vi.stubGlobal("MediaSource", stub.ctor);
    const urls = stubObjectUrl("blob:media");
    const onState = vi.fn();
    const { container } = render(<MsePlayer camera="front" onState={onState} />);

    openStream(FakeWebSocket.instances[0], stub);
    expect(container.querySelector("video")?.src).toBe("blob:media");

    act(() => FakeWebSocket.instances[0].onclose?.());
    act(() => vi.advanceTimersByTime(2000));
    expect(FakeWebSocket.instances).toHaveLength(2);
    openStream(FakeWebSocket.instances[1], stub);
    expect(urls.revoke).toHaveBeenCalledWith("blob:media");
    expect(container.querySelector("video")?.src).toBe("blob:media2");
  });

  it("reconnects when the stream stops sending or stalls", () => {
    vi.useFakeTimers();
    const stub = stubMediaSource();
    vi.stubGlobal("MediaSource", stub.ctor);
    stubObjectUrl();
    const onState = vi.fn();
    render(<MsePlayer camera="front" onState={onState} />);

    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.onopen?.();
      vi.advanceTimersByTime(7999);
    });
    expect(ws.closed).toBe(false);
    act(() => vi.advanceTimersByTime(1));
    expect(onState).toHaveBeenCalledWith("reconnecting");
    expect(ws.closed).toBe(true);

    act(() => vi.advanceTimersByTime(2000));
    expect(FakeWebSocket.instances).toHaveLength(2);

    // Now bring the second stream live and stall the video element.
    openStream(FakeWebSocket.instances[1], stub);
    act(() => {
      stub.buffers[0].emit("updateend");
      vi.advanceTimersByTime(1000);
    });
    const video = document.querySelector("video")!;
    act(() => {
      video.dispatchEvent(new Event("waiting"));
      vi.advanceTimersByTime(5000);
    });
    expect(onState).toHaveBeenLastCalledWith("reconnecting");
  });

  it("reports playback stats once a second and stops when paused or unmounted", () => {
    vi.useFakeTimers();
    const stub = stubMediaSource();
    vi.stubGlobal("MediaSource", stub.ctor);
    stubObjectUrl();
    const onStats = vi.fn();
    const { container, rerender, unmount } = render(<MsePlayer camera="front" onStats={onStats} />);
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "getVideoPlaybackQuality", {
      configurable: true,
      value: () => ({ totalVideoFrames: 100, droppedVideoFrames: 4 }),
    });
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 1280 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 720 });

    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.onopen?.();
      ws.onmessage?.({ data: new Uint8Array(1000).buffer } as MessageEvent);
      vi.advanceTimersByTime(1000);
    });
    expect(onStats).toHaveBeenCalledTimes(1);
    const stats = onStats.mock.calls[0][0];
    expect(stats.streamType).toBe("MSE");
    expect(stats.totalBytes).toBe(1000);
    expect(stats.bandwidth).toBeGreaterThan(0);
    expect(stats.totalFrames).toBe(100);
    expect(stats.droppedFrames).toBe(4);
    expect(stats.decodedFrames).toBe(96);
    expect(stats.droppedFrameRate).toBeCloseTo(0.04);
    expect(stats.width).toBe(1280);
    expect(stats.height).toBe(720);

    rerender(<MsePlayer camera="front" paused onStats={onStats} />);
    const calls = onStats.mock.calls.length;
    act(() => vi.advanceTimersByTime(3000));
    expect(onStats.mock.calls.length).toBe(calls);
    unmount();
  });

  it("reports the video resolution when metadata loads", () => {
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
    const onResolution = vi.fn();
    const { container } = render(<MsePlayer camera="front" onResolution={onResolution} />);
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 1080 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 1920 });
    fireEvent.loadedMetadata(video);
    expect(onResolution).toHaveBeenCalledWith({ width: 1080, height: 1920 });
  });

  it("has an accessible name on the video element", () => {
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
    const { container, rerender } = render(<MsePlayer camera="front_yard" />);
    expect(container.querySelector("video")).toHaveAttribute("aria-label", "Front Yard live stream");
    rerender(<MsePlayer camera="front_yard" label="Custom camera" />);
    expect(container.querySelector("video")).toHaveAttribute("aria-label", "Custom camera");
  });

  it("follows the muted prop", () => {
    vi.stubGlobal("MediaSource", stubMediaSource().ctor);
    const { container, rerender } = render(<MsePlayer camera="front" />);
    const video = container.querySelector("video")!;
    expect(video.muted).toBe(true);

    rerender(<MsePlayer camera="front" muted={false} />);
    expect(video.muted).toBe(false);
  });
});
