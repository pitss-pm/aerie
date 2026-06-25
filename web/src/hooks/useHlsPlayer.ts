// useHlsPlayer plays one HLS playlist in a video element: natively where the
// browser supports HLS (Safari), otherwise through Media Source Extensions by
// fetching the init segment and every media segment in order and keeping the
// buffer bounded as playback moves on.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

export type HlsState = "idle" | "loading" | "ready" | "error";

export type HlsPlayer = {
  videoRef: RefObject<HTMLVideoElement | null>;
  state: HlsState;
  error?: string;
  /** reload loads the same playlist again, e.g. after an error. */
  reload: () => void;
};

// Part is one entry of a playlist: an init segment (#EXT-X-MAP) or a media
// segment. A discontinuity marks the start of another recording.
type Part = { uri: string; init: boolean; discontinuity: boolean };

// parsePlaylist reads the codec name and the parts of a VOD playlist. Each new
// recording in it starts with #EXT-X-DISCONTINUITY and its own init segment.
function parsePlaylist(text: string): { codec?: string; parts: Part[] } {
  const parts: Part[] = [];
  let codec: string | undefined;
  let discontinuity = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-AERIE-CODEC:")) {
      codec = line.slice("#EXT-X-AERIE-CODEC:".length).trim();
    } else if (line === "#EXT-X-DISCONTINUITY") {
      discontinuity = true;
    } else if (line.startsWith("#EXT-X-MAP:")) {
      const uri = /URI="([^"]+)"/.exec(line)?.[1];
      if (uri) {
        parts.push({ uri, init: true, discontinuity });
        discontinuity = false;
      }
    } else if (!line.startsWith("#")) {
      parts.push({ uri: line, init: false, discontinuity });
      discontinuity = false;
    }
  }
  return { codec, parts };
}

const hex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

const reverse32 = (n: number) =>
  (((n & 0xff) << 24) | (((n >>> 8) & 0xff) << 16) | (((n >>> 16) & 0xff) << 8) | ((n >>> 24) & 0xff)) >>> 0;

// box finds a codec configuration box ("avcC", "hvcC", ...) in an init segment.
function box(b: Uint8Array, type: string): number {
  outer: for (let i = 0; i + type.length <= b.length; i++) {
    for (let j = 0; j < type.length; j++) {
      if (b[i + j] !== type.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

// codecOf names the codec an init segment carries, read from its codec box. It
// is the fallback when the playlist has no codec line, and how a discontinuity
// that switches codec is noticed.
function codecOf(init: Uint8Array): string | undefined {
  let i = box(init, "avcC");
  if (i >= 0 && i + 8 <= init.length) {
    return `avc1.${hex(init[i + 5])}${hex(init[i + 6])}${hex(init[i + 7])}`;
  }
  i = box(init, "hvcC");
  if (i >= 0 && i + 17 <= init.length) {
    const p = init[i + 5]; // profile space, tier and profile
    const space = ["", "A", "B", "C"][p >> 6];
    const tier = p & 0x20 ? "H" : "L";
    let s = `hvc1.${space}${p & 0x1f}.${reverse32(u32(init, i + 6)).toString(16).toUpperCase()}.${tier}${init[i + 16]}`;
    let n = 6; // constraint bytes, trailing zeros left out
    while (n > 0 && init[i + 9 + n] === 0) n--;
    for (let c = 0; c < n; c++) s += "." + hex(init[i + 10 + c]);
    return s;
  }
  if (box(init, "av01") >= 0) return "av01";
  if (box(init, "vpcC") >= 0) return "vp09";
  return undefined;
}

const family = (codec: string) => codec.split(".")[0];

const mime = (codec: string) => `video/mp4; codecs="${codec}"`;

// supported picks the most specific codec name the browser accepts.
function supported(codec: string): string {
  if (MediaSource.isTypeSupported(mime(codec))) return codec;
  if (MediaSource.isTypeSupported(mime(family(codec)))) return family(codec);
  throw new Error(`This browser cannot play ${codec}.`);
}

// once waits for one event, failing if the object reports an error first.
function once(target: EventTarget, name: string, failure?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clean();
      resolve();
    };
    const bad = () => {
      clean();
      reject(new Error("The video could not be decoded."));
    };
    const clean = () => {
      target.removeEventListener(name, done);
      if (failure) target.removeEventListener(failure, bad);
    };
    target.addEventListener(name, done);
    if (failure) target.addEventListener(failure, bad);
  });
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// get fetches one file, turning the server's JSON error into a message.
async function get(uri: string, signal: AbortSignal): Promise<Response> {
  const r = await fetch(uri, { signal, credentials: "same-origin" });
  if (r.ok) return r;
  const text = await r.text().catch(() => "");
  let message = r.statusText;
  try {
    message = (JSON.parse(text) as { message?: string }).message || message;
  } catch {
    // not JSON: keep the status text
  }
  throw new Error(message || `The video could not be fetched (${r.status}).`);
}

const fetchText = async (uri: string, signal: AbortSignal) => (await get(uri, signal)).text();

const fetchBytes = async (uri: string, signal: AbortSignal) =>
  new Uint8Array(await (await get(uri, signal)).arrayBuffer());

// idle waits until the buffer has finished its last append or remove.
const idle = async (buffer: SourceBuffer) => {
  if (buffer.updating) await once(buffer, "updateend", "error");
};

// trim drops video that playback has already passed, so memory stays bounded.
const trim = async (buffer: SourceBuffer, el: HTMLVideoElement) => {
  if (buffer.updating || buffer.buffered.length === 0) return;
  const start = buffer.buffered.start(0);
  const keep = el.currentTime - 60;
  if (keep - start < 5) return;
  buffer.remove(start, keep);
  await once(buffer, "updateend", "error");
};

// drop makes room when the browser reports the buffer is full.
const drop = async (buffer: SourceBuffer, el: HTMLVideoElement) => {
  if (buffer.buffered.length === 0) throw new Error("The video buffer is full.");
  await idle(buffer);
  const start = buffer.buffered.start(0);
  const end = Math.min(buffer.buffered.end(0), Math.max(el.currentTime, start + 10));
  buffer.remove(start, end);
  await once(buffer, "updateend", "error");
};

// throttle stops reading ahead while a lot of video is already buffered.
const throttle = async (el: HTMLVideoElement, stopped: () => boolean) => {
  while (!stopped()) {
    const b = el.buffered;
    if (b.length === 0 || b.end(b.length - 1) - el.currentTime < 60) return;
    await wait(500);
  }
};

// useHlsPlayer plays src, a VOD playlist URL, in the returned video element.
export function useHlsPlayer(src: string | null): HlsPlayer {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<HlsState>("idle");
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    setError(undefined);

    if (!src) {
      setState("idle");
      el.removeAttribute("src");
      el.load();
      return;
    }

    const abort = new AbortController();
    let stopped = false;
    let objectUrl: string | undefined;
    setState("loading");

    const fail = (e: unknown) => {
      if (stopped) return;
      setState("error");
      setError(e instanceof Error ? e.message : String(e));
    };
    const onError = () => fail(new Error(el.error?.message || "The recording cannot be played."));
    el.addEventListener("error", onError);

    const cleanup = () => {
      stopped = true;
      el.removeEventListener("error", onError);
      abort.abort();
      el.pause();
      el.removeAttribute("src");
      el.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };

    if (el.canPlayType("application/vnd.apple.mpegurl")) {
      el.src = src;
      el.play().catch(() => {});
      setState("ready");
      return cleanup;
    }

    const run = async () => {
      if (typeof MediaSource === "undefined") throw new Error("This browser cannot play HLS.");
      const base = new URL(src, location.href);
      const { codec: named, parts } = parsePlaylist(await fetchText(src, abort.signal));
      if (parts.length === 0) throw new Error("The recording has no video.");

      const first = parts.find((p) => p.init);
      let pending = first
        ? { uri: first.uri, data: await fetchBytes(new URL(first.uri, base).toString(), abort.signal) }
        : undefined;
      const codec = named ?? (pending && codecOf(pending.data));
      if (!codec) throw new Error("The recording does not say which codec it uses.");

      const source = new MediaSource();
      objectUrl = URL.createObjectURL(source);
      const opened = once(source, "sourceopen");
      el.src = objectUrl;
      await opened;
      if (stopped) return;

      const buffer = source.addSourceBuffer(mime(supported(codec)));
      let current = family(codec);
      let appends = 0;

      // append writes one chunk and waits until the buffer has taken it.
      const append = async (data: Uint8Array<ArrayBuffer>) => {
        for (;;) {
          await idle(buffer);
          await trim(buffer, el);
          try {
            buffer.appendBuffer(data);
            await once(buffer, "updateend", "error");
            return;
          } catch (e) {
            if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
            await drop(buffer, el);
          }
        }
      };

      for (const part of parts) {
        if (stopped) return;
        let data: Uint8Array<ArrayBuffer>;
        const first = pending;
        if (part.init && first && part.uri === first.uri) {
          data = first.data;
          pending = undefined;
        } else {
          data = await fetchBytes(new URL(part.uri, base).toString(), abort.signal);
        }
        if (stopped) return;
        if (part.init && part.discontinuity) {
          // Another recording: its init segment may carry another codec.
          const next = codecOf(data);
          if (next && family(next) !== current) {
            await idle(buffer);
            buffer.changeType(mime(supported(next)));
            current = family(next);
          }
        }
        await append(data);
        if (stopped) return;
        if (++appends === 1) {
          setState("ready");
          el.play().catch(() => {});
        }
        await throttle(el, () => stopped);
      }

      await idle(buffer);
      if (!stopped && source.readyState === "open") source.endOfStream();
    };

    run().catch(fail);
    return cleanup;
  }, [src, turn]);

  const reload = useCallback(() => {
    setError(undefined);
    setTurn((n) => n + 1);
  }, []);

  return { videoRef, state, error, reload };
}
