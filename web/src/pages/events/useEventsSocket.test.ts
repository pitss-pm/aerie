import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import {
  eventsSocketUrl,
  parseEventsMessage,
  RECONNECT_DELAYS_MS,
  useEventsSocket,
  type EventSocketMessage,
} from "./useEventsSocket";

class MockSocket {
  static instances: MockSocket[] = [];
  url: string;
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    MockSocket.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  message(data: unknown) {
    this.onmessage?.({ data: typeof data === "string" ? data : JSON.stringify(data) });
  }
  serverClose() {
    this.onclose?.();
  }
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  MockSocket.instances = [];
});

describe("events socket helpers", () => {
  it("builds the websocket URL from the page location", () => {
    expect(eventsSocketUrl({ protocol: "http:", host: "10.0.0.1:5080" })).toBe("ws://10.0.0.1:5080/ws");
    expect(eventsSocketUrl({ protocol: "https:", host: "nvr.example" })).toBe("wss://nvr.example/ws");
  });

  it("parses events frames and ignores other topics and bad frames", () => {
    expect(
      parseEventsMessage(
        JSON.stringify({ topic: "events", payload: JSON.stringify({ type: "new", before: {}, after: { id: "a" } }) }),
      ),
    ).toEqual({ type: "new", before: {}, after: { id: "a" } });
    expect(parseEventsMessage(JSON.stringify({ topic: "events", payload: { type: "end" } }))).toEqual({
      type: "end",
      before: undefined,
      after: undefined,
    });
    expect(parseEventsMessage(JSON.stringify({ topic: "stats", payload: "{}" }))).toBeUndefined();
    expect(parseEventsMessage("not json")).toBeUndefined();
    expect(parseEventsMessage(JSON.stringify({ topic: "events", payload: "{bad" }))).toBeUndefined();
    expect(parseEventsMessage(JSON.stringify({ topic: "events", payload: { type: "other" } }))).toBeUndefined();
    expect(parseEventsMessage(42)).toBeUndefined();
  });
});

describe("useEventsSocket", () => {
  it("connects while enabled, forwards events messages and stays off when paused", () => {
    vi.stubGlobal("WebSocket", MockSocket);
    const events: EventSocketMessage[] = [];
    const onEvent = vi.fn((m: EventSocketMessage) => events.push(m));
    const { rerender, unmount, result } = renderHook(
      ({ enabled }: { enabled: boolean }) => useEventsSocket(enabled, onEvent),
      { initialProps: { enabled: true } },
    );

    expect(MockSocket.instances).toHaveLength(1);
    const ws = MockSocket.instances[0];
    expect(ws.url).toBe("ws://localhost:3000/ws");
    expect(result.current.status).toBe("connecting");
    act(() => ws.open());
    expect(result.current.status).toBe("open");

    act(() =>
      ws.message({
        topic: "events",
        payload: JSON.stringify({ type: "new", after: { id: "ev-9" } }),
      }),
    );
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(events[0]).toEqual({ type: "new", before: undefined, after: { id: "ev-9" } });

    // Other topics are ignored.
    act(() => ws.message({ topic: "stats", payload: "{}" }));
    expect(onEvent).toHaveBeenCalledTimes(1);

    // Pausing closes the socket and ignores events.
    rerender({ enabled: false });
    expect(ws.closed).toBe(true);
    expect(result.current.status).toBe("off");
    rerender({ enabled: true });
    expect(MockSocket.instances).toHaveLength(2);

    unmount();
    expect(MockSocket.instances[1].closed).toBe(true);
  });

  it("reconnects with backoff after a close", () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", MockSocket);
    const onEvent = vi.fn();
    renderHook(() => useEventsSocket(true, onEvent));
    expect(MockSocket.instances).toHaveLength(1);
    const first = MockSocket.instances[0];
    first.serverClose();

    act(() => vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0] - 1));
    expect(MockSocket.instances).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(MockSocket.instances).toHaveLength(2);

    // A second close waits longer.
    MockSocket.instances[1].serverClose();
    act(() => vi.advanceTimersByTime(RECONNECT_DELAYS_MS[1]));
    expect(MockSocket.instances).toHaveLength(3);

    // Reconnecting succeeds and a later close starts the backoff over.
    act(() => MockSocket.instances[2].open());
    MockSocket.instances[2].serverClose();
    act(() => vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0]));
    expect(MockSocket.instances).toHaveLength(4);
  });

  it("does nothing when disabled", () => {
    vi.stubGlobal("WebSocket", MockSocket);
    const { result } = renderHook(() => useEventsSocket(false, vi.fn()));
    expect(MockSocket.instances).toHaveLength(0);
    expect(result.current.status).toBe("off");
  });
});
