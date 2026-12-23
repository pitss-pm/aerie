import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import MsePlayer from "../components/MsePlayer";
import { FakeWebSocket } from "../test/live";

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal(
    "MediaSource",
    class {
      addEventListener() {}
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const answer = (value: string) =>
  act(() => {
    FakeWebSocket.instances.at(-1)!.onmessage?.({ data: JSON.stringify({ type: "error", value }) } as MessageEvent);
  });

describe("useMsePlayer with a camera that sends nothing", () => {
  it("says so and asks again later", () => {
    const onState = vi.fn();
    render(<MsePlayer camera="yard" onState={onState} />);

    answer("the camera is not sending video");
    expect(onState).toHaveBeenLastCalledWith("error", "The camera is not sending video");
    expect(FakeWebSocket.instances[0].closed).toBe(true);

    act(() => vi.advanceTimersByTime(5000));
    expect(FakeWebSocket.instances).toHaveLength(2);
    answer("the camera is not sending video");
    act(() => vi.advanceTimersByTime(5000));
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  it("still gives up on other errors", () => {
    render(<MsePlayer camera="yard" />);
    answer("mse: the browser cannot play hvc1");
    act(() => vi.advanceTimersByTime(60_000));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
