import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TalkPad from "./TalkPad";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

// FakeAudioContext stands in for the browser's audio graph. decoded is what
// decodeAudioData returns in the file test.
class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static decoded: AudioBuffer | undefined;

  sampleRate = 48000;
  destination = {};
  close = vi.fn(async () => {});
  decodeAudioData = vi.fn(async () => {
    if (!FakeAudioContext.decoded) throw new Error("nothing to decode");
    return FakeAudioContext.decoded;
  });

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createMediaStreamSource() {
    return { connect: vi.fn(), disconnect: vi.fn() };
  }

  createScriptProcessor() {
    return { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null as ((e: unknown) => void) | null };
  }
}

// FakeWebSocket lets a test play the server: ready() sends the ready message.
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  url: string;
  readyState = FakeWebSocket.OPEN;
  bufferedAmount = 0;
  sent: ArrayBuffer[] = [];
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void | Promise<void>) | null = null;
  send = vi.fn((data: ArrayBuffer) => {
    this.sent.push(data);
  });
  close = vi.fn(() => {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  });

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
}

const secureDescriptor = Object.getOwnPropertyDescriptor(window, "isSecureContext");
const mediaDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

function setSecureContext(secure: boolean) {
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: secure });
}

function setMediaDevices(getUserMedia: unknown) {
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
}

beforeEach(() => {
  stubAntdEnvironment();
  FakeAudioContext.instances = [];
  FakeAudioContext.decoded = undefined;
  FakeWebSocket.instances = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (secureDescriptor) Object.defineProperty(window, "isSecureContext", secureDescriptor);
  else Reflect.deleteProperty(window, "isSecureContext");
  if (mediaDescriptor) Object.defineProperty(navigator, "mediaDevices", mediaDescriptor);
  else Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("TalkPad", () => {
  it("disables Talk and Record without a secure context and links to HTTPS", async () => {
    setSecureContext(false);
    stubFetch((url) => {
      if (url === "/api/aerie/talk") return jsonResponse({ https_port: 8443, max_seconds: 60 });
      return jsonResponse({ message: "Not Found" }, 404, "Not Found");
    });
    const user = userEvent.setup();
    render(<TalkPad camera="front" title="Front" />);
    await user.click(screen.getByRole("button", { name: "Talk to Front" }));

    expect(await screen.findByText(/The microphone needs HTTPS/)).toBeInTheDocument();
    for (const name of [/Talk$/, /Two-way call$/, /Record$/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    const link = await screen.findByRole("link", { name: "Open the secure page" });
    expect(link).toHaveAttribute("href", `https://${location.hostname}:8443${location.pathname}${location.hash}`);
  });

  it("posts a chosen file as application/octet-stream", async () => {
    setSecureContext(true);
    setMediaDevices(vi.fn());
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const samples = new Float32Array([0.5, -0.5, 0.25]);
    FakeAudioContext.decoded = {
      length: samples.length,
      numberOfChannels: 1,
      sampleRate: 8000,
      getChannelData: () => samples,
    } as unknown as AudioBuffer;
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/talk/front" && init?.method === "POST") return jsonResponse({ success: true });
      return jsonResponse({ message: "Not Found" }, 404, "Not Found");
    });
    const user = userEvent.setup();
    render(<TalkPad camera="front" title="Front" />);
    await user.click(screen.getByRole("button", { name: "Talk to Front" }));

    const file = new File([new Uint8Array([1, 2, 3, 4])], "voice.wav", { type: "audio/wav" });
    await user.upload(screen.getByLabelText("Sound file for Front"), file);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Message sent to the camera."));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(post?.[0]).toBe("/api/aerie/talk/front");
    expect(post?.[1]?.headers).toEqual({ "Content-Type": "application/octet-stream" });
    expect(post?.[1]?.body).toBeInstanceOf(ArrayBuffer);
    expect((post?.[1]?.body as ArrayBuffer).byteLength).toBe(samples.length * 2);
  });

  it("opens a call, reports ready, and stops the microphone on hang up", async () => {
    setSecureContext(true);
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] };
    const getUserMedia = vi.fn(async () => stream);
    setMediaDevices(getUserMedia);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const onCall = vi.fn();
    const user = userEvent.setup();
    render(<TalkPad camera="front" title="Front" onCall={onCall} />);
    await user.click(screen.getByRole("button", { name: "Talk to Front" }));
    await user.click(await screen.findByRole("button", { name: /Two-way call/ }));

    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe(`ws://${location.host}/api/aerie/talk/front/ws`);
    expect(getUserMedia).not.toHaveBeenCalled();

    await act(async () => {
      await ws.onmessage?.({ data: JSON.stringify({ ready: true }) });
    });
    await waitFor(() => expect(onCall).toHaveBeenCalledWith(true));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(track.stop).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Hang up" }));
    await waitFor(() => expect(onCall).toHaveBeenCalledWith(false));
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(ws.close).toHaveBeenCalled();
  });
});
