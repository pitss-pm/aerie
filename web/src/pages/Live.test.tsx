import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import Live from "./Live";
import type { Camera } from "../types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

// FakeWebSocket keeps the live players from opening a real connection.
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

const cameras: Camera[] = [
  { name: "front", running_here: true },
  { name: "garage", owner: "nvr-b", running_here: false },
  { name: "garden", running_here: false },
];

beforeEach(() => {
  stubAntdEnvironment();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Live", () => {
  it("shows a skeleton while the cameras load", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((res) => (answer = res))));
    const { container } = render(<Live />);

    expect(container.querySelector(".ant-skeleton")).not.toBeNull();

    answer(jsonResponse(cameras));
    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
  });

  it("shows one card per camera and who records an offline camera", async () => {
    stubFetch(() => jsonResponse(cameras));
    const { container } = render(<Live />);

    await waitFor(() => expect(container.querySelectorAll(".camera-card")).toHaveLength(3));
    expect(screen.getByText("front")).toBeInTheDocument();
    expect(screen.getByText("here")).toBeInTheDocument();
    expect(screen.getByText("Recorded by nvr-b")).toBeInTheDocument();
    expect(screen.getByText("Recorded by another device")).toBeInTheDocument();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0].url).toContain("/live/mse/api/ws?src=front");
  });

  it("shows an error alert when the cameras cannot be read", async () => {
    stubFetch(() => {
      throw new Error("the network is down");
    });
    render(<Live />);

    expect(await screen.findByText("The cameras cannot be read")).toBeInTheDocument();
    expect(screen.getByText("the network is down")).toBeInTheDocument();
  });

  it("shows the empty state when the pool has no cameras", async () => {
    stubFetch(() => jsonResponse([]));
    render(<Live />);

    expect(await screen.findByText("No cameras in the pool.")).toBeInTheDocument();
  });
});
