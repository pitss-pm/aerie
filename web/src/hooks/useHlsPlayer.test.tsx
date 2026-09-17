import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { parsePlaylist, useHlsPlayer, type HlsPlayer } from "./useHlsPlayer";
import { stubAntdEnvironment, stubFetch } from "../test/helpers";

const enc = new TextEncoder();
const dec = new TextDecoder();

// initBytes returns an init segment carrying an avcC box for avc1.644028, or
// an hvcC box when hevc is set.
function initBytes(kind: "avc" | "hevc" = "avc"): Uint8Array {
  if (kind === "hevc") {
    const b = new Uint8Array(24);
    b.set(enc.encode("hvcC"), 4);
    b[9] = 0x01; // main profile, main tier
    b[20] = 0x5a;
    return b;
  }
  const b = new Uint8Array(14);
  b.set(enc.encode("avcC"), 4);
  b[9] = 0x64;
  b[10] = 0x40;
  b[11] = 0x28;
  return b;
}

function playlistText(count: number, opts: { codec?: string; duration?: number; runs?: number[] } = {}): string {
  const duration = opts.duration ?? 6;
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-TARGETDURATION:6"];
  if (opts.codec) lines.push(`#EXT-X-AERIE-CODEC:${opts.codec}`);
  lines.push('#EXT-X-MAP:URI="/vod/init-0.mp4"');
  for (let i = 0; i < count; i++) {
    if (opts.runs?.includes(i)) {
      lines.push("#EXT-X-DISCONTINUITY", `#EXT-X-MAP:URI="/vod/init-${i}.mp4"`);
    }
    lines.push(`#EXTINF:${duration.toFixed(3)},`, `/vod/seg${i}.m4s`);
  }
  lines.push("#EXT-X-ENDLIST");
  return lines.join("\n");
}

function textResponse(text: string): Response {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    text: async () => text,
    arrayBuffer: async () => enc.encode(text).buffer,
  } as unknown as Response;
}

function bytesResponse(data: Uint8Array): Response {
  const copy = data.slice();
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    text: async () => dec.decode(copy),
    arrayBuffer: async () => copy.buffer,
  } as unknown as Response;
}

type Op = { type: "init" | "media"; start?: number; end?: number; text: string };

class FakeSourceBuffer extends EventTarget {
  updating = false;
  ranges: [number, number][] = [];
  ops: Op[] = [];
  changeTypes: string[] = [];
  parent: FakeMediaSource;

  constructor(parent: FakeMediaSource) {
    super();
    this.parent = parent;
  }

  get buffered(): TimeRanges {
    const ranges = this.ranges;
    return {
      length: ranges.length,
      start: (i: number) => ranges[i][0],
      end: (i: number) => ranges[i][1],
    } as TimeRanges;
  }

  addRange(start: number, end: number) {
    this.ranges.push([start, end]);
    this.ranges.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const r of this.ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1] + 0.001) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    this.ranges = merged;
  }

  appendBuffer(data: Uint8Array) {
    if (this.updating) throw new DOMException("The SourceBuffer is updating.", "InvalidStateError");
    this.updating = true;
    if (this.parent.readyState === "ended") this.parent.readyState = "open";
    const text = dec.decode(data);
    if (text.startsWith("{")) {
      const seg = JSON.parse(text) as { start: number; end: number };
      this.ops.push({ type: "media", start: seg.start, end: seg.end, text });
      this.addRange(seg.start, seg.end);
    } else {
      this.ops.push({ type: "init", text: `init:${text.length}` });
    }
    queueMicrotask(() => {
      this.updating = false;
      this.dispatchEvent(new Event("updateend"));
    });
  }

  remove(start: number, end: number) {
    if (this.updating) throw new DOMException("The SourceBuffer is updating.", "InvalidStateError");
    this.updating = true;
    const next: [number, number][] = [];
    for (const [a, b] of this.ranges) {
      if (b <= start || a >= end) {
        next.push([a, b]);
        continue;
      }
      if (a < start) next.push([a, start]);
      if (b > end) next.push([end, b]);
    }
    this.ranges = next;
    queueMicrotask(() => {
      this.updating = false;
      this.dispatchEvent(new Event("updateend"));
    });
  }

  changeType(mime: string) {
    this.changeTypes.push(mime);
  }
}

class FakeMediaSource extends EventTarget {
  static instances: FakeMediaSource[] = [];
  static supported: (mime: string) => boolean = () => true;
  static isTypeSupported = (mime: string) => FakeMediaSource.supported(mime);
  readyState: "closed" | "open" | "ended" = "closed";
  duration = Number.NaN;
  buffer = new FakeSourceBuffer(this);
  mime = "";

  constructor() {
    super();
    FakeMediaSource.instances.push(this);
    queueMicrotask(() => {
      this.readyState = "open";
      this.dispatchEvent(new Event("sourceopen"));
    });
  }

  addSourceBuffer(mime: string) {
    this.mime = mime;
    return this.buffer;
  }

  endOfStream() {
    this.readyState = "ended";
  }
}

function Harness({ src, capture }: { src: string | null; capture?: (p: HlsPlayer) => void }) {
  const player = useHlsPlayer(src);
  capture?.(player);
  return (
    <div>
      <video data-testid="video" ref={player.videoRef} />
      <span data-testid="state">{player.state}</span>
      <span data-testid="error">{player.error ?? ""}</span>
      <span data-testid="buffering">{String(player.buffering)}</span>
    </div>
  );
}

type Day = {
  playlist: string;
  init?: (kind: "avc" | "hevc") => Uint8Array;
  fetched: string[];
  fetchedIndexes: () => number[];
  hanging?: Set<string>;
  segDuration?: number;
};

function stubVod(options: {
  playlist: string;
  init?: (kind: "avc" | "hevc") => Uint8Array;
  hanging?: Set<string>;
  segDuration?: number;
  fails?: Set<string>;
}): Day {
  const fetched: string[] = [];
  const duration = options.segDuration ?? 6;
  const init = options.init ?? ((kind: "avc" | "hevc") => initBytes(kind));
  stubFetch((url, init_) => {
    const path = new URL(url, location.href).pathname;
    fetched.push(path);
    const signal = init_?.signal;
    if (options.fails?.has(path)) {
      return { ok: false, status: 502, statusText: "Bad Gateway", text: async () => '{"message":"storage failed"}' } as unknown as Response;
    }
    if (options.hanging?.has(path)) {
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" })));
      });
    }
    if (path.endsWith("master.m3u8")) return textResponse(options.playlist);
    if (path.startsWith("/vod/init")) return bytesResponse(init("avc"));
    const m = /\/vod\/seg(\d+)\.m4s$/.exec(path);
    if (m) {
      const i = Number(m[1]);
      return bytesResponse(enc.encode(JSON.stringify({ start: i * duration, end: (i + 1) * duration })));
    }
    throw new Error(`unexpected request ${path}`);
  });
  return {
    playlist: options.playlist,
    init,
    fetched,
    fetchedIndexes: () =>
      fetched
        .map((p) => /\/vod\/seg(\d+)\.m4s$/.exec(p)?.[1])
        .filter((v): v is string => v !== undefined)
        .map(Number),
    hanging: options.hanging,
    segDuration: duration,
  };
}

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(() => {
  stubAntdEnvironment();
  FakeMediaSource.instances = [];
  FakeMediaSource.supported = () => true;
  vi.stubGlobal("MediaSource", FakeMediaSource);
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:ms"), revokeObjectURL: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalCreate) URL.createObjectURL = originalCreate;
  else delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
  if (originalRevoke) URL.revokeObjectURL = originalRevoke;
  else delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
});

const video = () => screen.getByTestId("video") as HTMLVideoElement;
const state = () => screen.getByTestId("state").textContent;

describe("parsePlaylist", () => {
  it("reads durations, init segments and discontinuities", () => {
    const pl = parsePlaylist(
      [
        "#EXTM3U",
        "#EXT-X-AERIE-CODEC:avc1.640028",
        '#EXT-X-MAP:URI="/vod/a-init.mp4"',
        "#EXTINF:6.000,",
        "/vod/a1.m4s",
        "#EXTINF:3.500,",
        "/vod/a2.m4s",
        "#EXT-X-DISCONTINUITY",
        '#EXT-X-MAP:URI="/vod/b-init.mp4"',
        "#EXTINF:4.000,",
        "/vod/b1.m4s",
        "#EXT-X-ENDLIST",
      ].join("\n"),
    );
    expect(pl.codec).toBe("avc1.640028");
    expect(pl.segments).toEqual([
      { uri: "/vod/a1.m4s", start: 0, end: 6, initUri: "/vod/a-init.mp4", initDiscontinuity: false },
      { uri: "/vod/a2.m4s", start: 6, end: 9.5, initUri: "/vod/a-init.mp4", initDiscontinuity: false },
      { uri: "/vod/b1.m4s", start: 9.5, end: 13.5, initUri: "/vod/b-init.mp4", initDiscontinuity: true },
    ]);
  });
});

describe("useHlsPlayer", () => {
  it("starts from the first fragment and buffers only a short lookahead", async () => {
    const day = stubVod({ playlist: playlistText(60, { codec: "avc1.640028" }) });
    render(<Harness src="/vod/master.m3u8" />);

    await waitFor(() => expect(state()).toBe("ready"));
    expect(video().getAttribute("src")).toBe("blob:ms");
    // Only the first five 6-second fragments (30 s) are read ahead.
    await waitFor(() => expect(day.fetchedIndexes()).toEqual([0, 1, 2, 3, 4]));
    expect(day.fetched.filter((p) => p.startsWith("/vod/init"))).toHaveLength(1);
    expect(day.fetched).toContain("/vod/master.m3u8");
    const buffer = FakeMediaSource.instances[0].buffer;
    expect(buffer.ops.filter((o) => o.type === "init")).toHaveLength(1);
    expect(buffer.ops.filter((o) => o.type === "media").map((o) => o.start)).toEqual([0, 6, 12, 18, 24]);
  });

  it("seeks far by fetching only the target fragment and its lookahead", async () => {
    const day = stubVod({ playlist: playlistText(60, { codec: "avc1.640028" }) });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(day.fetchedIndexes()).toEqual([0, 1, 2, 3, 4]));
    const buffer = FakeMediaSource.instances[0].buffer;
    day.fetched.length = 0;

    // Jump to 300 s: the 51st fragment (index 50). No earlier fragment is read.
    video().currentTime = 300;
    act(() => {
      video().dispatchEvent(new Event("seeking"));
    });

    await waitFor(() => expect(day.fetchedIndexes()).toContain(50));
    await waitFor(() => expect(day.fetchedIndexes()).toEqual([50, 51, 52, 53, 54]));
    expect(day.fetchedIndexes().some((i) => i < 50)).toBe(false);
    expect(buffer.ops.filter((o) => o.type === "media").map((o) => o.start)).toContain(300);
    // Old video behind the playhead was trimmed.
    expect(buffer.ranges[0][0]).toBeGreaterThanOrEqual(300);

    // Seeking inside what is already buffered fetches nothing.
    day.fetched.length = 0;
    video().currentTime = 312;
    act(() => {
      video().dispatchEvent(new Event("seeking"));
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(day.fetched).toEqual([]);

    // Seeking back to an unbuffered early fragment fetches from there, not
    // from the start of the clip.
    day.fetched.length = 0;
    video().currentTime = 12;
    act(() => {
      video().dispatchEvent(new Event("seeking"));
    });
    await waitFor(() => expect(day.fetchedIndexes()).toContain(2));
    await waitFor(() => expect(day.fetchedIndexes().length).toBeGreaterThanOrEqual(5));
    expect(day.fetchedIndexes().some((i) => i < 2)).toBe(false);
  });

  it("aborts an in-flight fragment when a newer seek arrives", async () => {
    const day = stubVod({ playlist: playlistText(60, { codec: "avc1.640028" }), hanging: new Set(["/vod/seg10.m4s"]) });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("ready"));
    const buffer = FakeMediaSource.instances[0].buffer;

    // Seek to 60 s (fragment 10), whose fetch never answers on its own.
    video().currentTime = 60;
    act(() => {
      video().dispatchEvent(new Event("seeking"));
    });
    await waitFor(() => expect(day.fetchedIndexes()).toContain(10));

    // While fragment 10 is still loading, seek to 240 s (fragment 40).
    video().currentTime = 240;
    act(() => {
      video().dispatchEvent(new Event("seeking"));
    });
    await waitFor(() => expect(day.fetchedIndexes()).toContain(40));
    await waitFor(() => expect(buffer.ops.some((o) => o.type === "media" && o.start === 240)).toBe(true));
    // The abandoned fragment was aborted and never appended.
    expect(buffer.ops.some((o) => o.type === "media" && o.start === 60)).toBe(false);
    expect(day.fetchedIndexes().filter((i) => i >= 10 && i < 40)).toEqual([10]);
  });

  it("loads further fragments as playback approaches the end of the buffer", async () => {
    const day = stubVod({ playlist: playlistText(20, { codec: "avc1.640028" }) });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(day.fetchedIndexes()).toEqual([0, 1, 2, 3, 4]));

    // Playback reaches 20 s: fewer than 30 s remain buffered, so more loads.
    video().currentTime = 20;
    act(() => {
      video().dispatchEvent(new Event("timeupdate"));
    });
    await waitFor(() => expect(day.fetchedIndexes()).toContain(8));
    expect(day.fetchedIndexes().slice(0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(day.fetchedIndexes()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("switches the init segment and codec across a discontinuity", async () => {
    FakeMediaSource.supported = (mime) => mime.includes("avc1") || mime.includes("hvc1");
    const playlist = playlistText(12, { codec: "avc1.640028", runs: [6] });
    // The first init is avc; the init at fragment 6 is HEVC.
    stubFetch((url) => {
      const path = new URL(url, location.href).pathname;
      if (path.endsWith("master.m3u8")) return textResponse(playlist);
      if (path === "/vod/init-0.mp4") return bytesResponse(initBytes("avc"));
      if (path === "/vod/init-6.mp4") return bytesResponse(initBytes("hevc"));
      const m = /\/vod\/seg(\d+)\.m4s$/.exec(path);
      if (m) {
        const i = Number(m[1]);
        return bytesResponse(enc.encode(JSON.stringify({ start: i * 6, end: (i + 1) * 6 })));
      }
      throw new Error(`unexpected ${path}`);
    });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("ready"));
    const buffer = FakeMediaSource.instances[0].buffer;
    expect(buffer.changeTypes).toEqual([]);

    // Jump into the second recording (fragment 8, at 48 s).
    video().currentTime = 48;
    act(() => {
      video().dispatchEvent(new Event("seeking"));
    });
    await waitFor(() => expect(buffer.ops.some((o) => o.type === "media" && o.start === 48)).toBe(true));
    expect(buffer.changeTypes).toHaveLength(1);
    expect(buffer.changeTypes[0]).toContain("hvc1");
    // The second recording's init was appended before its media: one init at
    // the start, then a second init right before fragment 8.
    const inits = buffer.ops.map((o, i) => (o.type === "init" ? i : -1)).filter((i) => i >= 0);
    expect(inits).toHaveLength(2);
    const media48 = buffer.ops.findIndex((o) => o.type === "media" && o.start === 48);
    expect(inits[1]).toBeLessThan(media48);
  });

  it("uses native HLS only when Media Source is unavailable", async () => {
    vi.stubGlobal("MediaSource", undefined);
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
    const fetchMock = stubFetch(() => {
      throw new Error("native playback should not fetch");
    });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("ready"));
    expect(video().getAttribute("src")).toBe("/vod/master.m3u8");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a clear error when neither MSE nor native HLS can play", async () => {
    vi.stubGlobal("MediaSource", undefined);
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("error"));
    expect(screen.getByTestId("error")).toHaveTextContent("This browser cannot play HLS.");
  });

  it("prefers MSE even when the browser advertises native HLS", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
    const day = stubVod({ playlist: playlistText(4, { codec: "avc1.640028" }) });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("ready"));
    expect(video().getAttribute("src")).toBe("blob:ms");
    expect(day.fetched).toContain("/vod/master.m3u8");
  });

  it("reads the codec from the init segment when the playlist has no codec line", async () => {
    stubVod({ playlist: playlistText(4) });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("ready"));
    expect(FakeMediaSource.instances[0].mime).toBe('video/mp4; codecs="avc1.644028"');
  });

  it("names the codec it cannot play", async () => {
    FakeMediaSource.supported = () => false;
    stubVod({ playlist: playlistText(4, { codec: "hvc1.1.6.L150.90" }) });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("error"));
    expect(screen.getByTestId("error")).toHaveTextContent("This browser cannot play hvc1.1.6.L150.90.");
  });

  it("surfaces a playlist fetch failure", async () => {
    stubVod({ playlist: playlistText(4, { codec: "avc1.640028" }), fails: new Set(["/vod/master.m3u8"]) });
    render(<Harness src="/vod/master.m3u8" />);
    await waitFor(() => expect(state()).toBe("error"));
    expect(screen.getByTestId("error")).toHaveTextContent("storage failed");
  });

  it("shows buffering after waiting three seconds and clears it on playing", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("MediaSource", undefined);
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
    render(<Harness src="/vod/master.m3u8" />);
    expect(state()).toBe("ready");

    act(() => {
      video().dispatchEvent(new Event("waiting"));
      vi.advanceTimersByTime(2999);
    });
    expect(screen.getByTestId("buffering")).toHaveTextContent("false");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("buffering")).toHaveTextContent("true");
    act(() => {
      video().dispatchEvent(new Event("playing"));
    });
    expect(screen.getByTestId("buffering")).toHaveTextContent("false");
  });

  it("reloads the playlist on reload()", async () => {
    let current: HlsPlayer | undefined;
    const day = stubVod({ playlist: playlistText(4, { codec: "avc1.640028" }) });
    render(<Harness src="/vod/master.m3u8" capture={(p) => (current = p)} />);
    await waitFor(() => expect(state()).toBe("ready"));
    const before = day.fetched.filter((p) => p === "/vod/master.m3u8").length;
    act(() => current?.reload());
    await waitFor(() => expect(day.fetched.filter((p) => p === "/vod/master.m3u8").length).toBe(before + 1));
    await waitFor(() => expect(state()).toBe("ready"));
  });
});
