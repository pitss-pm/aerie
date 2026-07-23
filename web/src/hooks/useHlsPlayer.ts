// useHlsPlayer plays one HLS playlist in a video element. It prefers Media
// Source Extensions, where it loads only the fragments needed around the
// playhead (a seek jumps straight to the target fragment instead of reading
// the clip from the start), and falls back to native HLS only where Media
// Source is unavailable, such as iOS Safari.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

export type HlsState = "idle" | "loading" | "ready" | "error";

export type HlsPlayer = {
  videoRef: RefObject<HTMLVideoElement | null>;
  state: HlsState;
  error?: string;
  /** buffering turns true when the video has waited for data for 3 seconds. */
  buffering: boolean;
  /** turn counts reloads, so settings can be reapplied after one. */
  turn: number;
  /** reload loads the same playlist again, e.g. after an error. */
  reload: () => void;
};

// InitInfo is an #EXT-X-MAP init segment. discontinuity marks the start of
// another recording in the playlist.
type InitInfo = { uri: string; discontinuity: boolean };

// Segment is one media fragment with its place on the playlist timeline, in
// seconds from the start of the playlist, and the init segment it belongs to.
type Segment = {
  uri: string;
  start: number;
  end: number;
  initUri?: string;
  initDiscontinuity: boolean;
};

export type Playlist = { codec?: string; segments: Segment[]; inits: Map<string, InitInfo> };

// parsePlaylist reads a VOD playlist into timed segments. Each #EXTINF gives a
// segment's duration; #EXT-X-MAP switches the init segment and
// #EXT-X-DISCONTINUITY marks the start of another recording.
export function parsePlaylist(text: string): Playlist {
  const segments: Segment[] = [];
  const inits = new Map<string, InitInfo>();
  let codec: string | undefined;
  let cursor = 0;
  let pendingInit: InitInfo | undefined;
  let pendingDiscontinuity = false;
  let pendingDuration: number | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-AERIE-CODEC:")) {
      codec = line.slice("#EXT-X-AERIE-CODEC:".length).trim() || undefined;
    } else if (line === "#EXT-X-DISCONTINUITY") {
      pendingDiscontinuity = true;
    } else if (line.startsWith("#EXT-X-MAP:")) {
      const uri = /URI="([^"]+)"/.exec(line)?.[1];
      if (uri) {
        pendingInit = { uri, discontinuity: pendingDiscontinuity };
        if (!inits.has(uri)) inits.set(uri, pendingInit);
        pendingDiscontinuity = false;
      }
    } else if (line.startsWith("#EXTINF:")) {
      const value = parseFloat(line.slice("#EXTINF:".length));
      pendingDuration = Number.isFinite(value) && value > 0 ? value : undefined;
    } else if (!line.startsWith("#")) {
      const duration = pendingDuration ?? 1;
      segments.push({
        uri: line,
        start: cursor,
        end: cursor + duration,
        initUri: pendingInit?.uri,
        initDiscontinuity: pendingInit?.discontinuity ?? false,
      });
      cursor += duration;
      pendingDuration = undefined;
      pendingDiscontinuity = false;
    }
  }
  return { codec, segments, inits };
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
  const check = typeof MediaSource !== "undefined" ? MediaSource.isTypeSupported : undefined;
  if (typeof check !== "function") return codec;
  if (check.call(MediaSource, mime(codec))) return codec;
  if (check.call(MediaSource, mime(family(codec)))) return family(codec);
  throw new Error(`This browser cannot play ${codec}.`);
}

const abortError = () => {
  const e = new Error("Aborted");
  e.name = "AbortError";
  return e;
};

// once waits for one event, failing if the object reports an error or the
// wait is aborted first.
function once(target: EventTarget, name: string, failure?: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const done = () => {
      clean();
      resolve();
    };
    const bad = () => {
      clean();
      reject(new Error("The video could not be decoded."));
    };
    const cancelled = () => {
      clean();
      reject(abortError());
    };
    const clean = () => {
      target.removeEventListener(name, done);
      if (failure) target.removeEventListener(failure, bad);
      signal?.removeEventListener("abort", cancelled);
    };
    target.addEventListener(name, done);
    if (failure) target.addEventListener(failure, bad);
    signal?.addEventListener("abort", cancelled, { once: true });
  });
}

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
const idle = async (buffer: SourceBuffer, signal?: AbortSignal) => {
  if (buffer.updating) await once(buffer, "updateend", "error", signal);
};

// trim drops video that playback has already passed, so memory stays bounded.
const trim = async (buffer: SourceBuffer, el: HTMLVideoElement, signal?: AbortSignal) => {
  if (buffer.updating || buffer.buffered.length === 0) return;
  const start = buffer.buffered.start(0);
  const keep = el.currentTime - 60;
  if (keep - start < 5) return;
  buffer.remove(start, keep);
  await once(buffer, "updateend", "error", signal);
};

// drop makes room when the browser reports the buffer is full.
const drop = async (buffer: SourceBuffer, el: HTMLVideoElement, signal?: AbortSignal) => {
  if (buffer.buffered.length === 0) throw new Error("The video buffer is full.");
  await idle(buffer, signal);
  const start = buffer.buffered.start(0);
  const end = Math.min(buffer.buffered.end(0), Math.max(el.currentTime, start + 10));
  buffer.remove(start, end);
  await once(buffer, "updateend", "error", signal);
};

// Seconds of video to keep buffered ahead of the playhead.
const LOOKAHEAD = 30;
// How long a waiting video must stall before the player shows a spinner.
const BUFFERING_DELAY = 3000;

// useHlsPlayer plays src, a VOD playlist URL, in the returned video element.
export function useHlsPlayer(src: string | null): HlsPlayer {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<HlsState>("idle");
  const [error, setError] = useState<string>();
  const [buffering, setBuffering] = useState(false);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    setError(undefined);
    setBuffering(false);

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

    let bufferingTimer: ReturnType<typeof setTimeout> | undefined;
    const clearBuffering = () => {
      if (bufferingTimer !== undefined) {
        clearTimeout(bufferingTimer);
        bufferingTimer = undefined;
      }
      setBuffering(false);
    };
    const onWaiting = () => {
      if (bufferingTimer !== undefined) return;
      bufferingTimer = setTimeout(() => {
        bufferingTimer = undefined;
        if (!stopped) setBuffering(true);
      }, BUFFERING_DELAY);
    };
    const onPlaying = () => clearBuffering();
    el.addEventListener("waiting", onWaiting);
    el.addEventListener("playing", onPlaying);
    el.addEventListener("canplay", onPlaying);

    const fail = (e: unknown) => {
      if (stopped) return;
      clearBuffering();
      setState("error");
      setError(e instanceof Error ? e.message : String(e));
    };
    const onError = () => fail(new Error(el.error?.message || "The recording cannot be played."));
    el.addEventListener("error", onError);

    const cleanup = () => {
      stopped = true;
      if (bufferingTimer !== undefined) clearTimeout(bufferingTimer);
      el.removeEventListener("error", onError);
      el.removeEventListener("waiting", onWaiting);
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("canplay", onPlaying);
      abort.abort();
      el.pause();
      el.removeAttribute("src");
      el.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };

    // Media Source is preferred wherever it exists; native HLS is only the
    // fallback for browsers without it (iOS Safari).
    if (typeof MediaSource === "undefined") {
      if (el.canPlayType("application/vnd.apple.mpegurl")) {
        el.src = src;
        el.play().catch(() => {});
        setState("ready");
        return cleanup;
      }
      setState("error");
      setError("This browser cannot play HLS.");
      return cleanup;
    }

    const run = async () => {
      const base = new URL(src, location.href);
      const playlist = parsePlaylist(await fetchText(src, abort.signal));
      const segments = playlist.segments;
      if (segments.length === 0) throw new Error("The recording has no video.");
      if (stopped) return;

      // The codec comes from the playlist line, or from the first init
      // segment's codec box when the server did not name it.
      const firstInitUri = segments[0].initUri;
      let pendingInit: { uri: string; data: Uint8Array<ArrayBuffer> } | undefined;
      if (firstInitUri) {
        pendingInit = {
          uri: firstInitUri,
          data: await fetchBytes(new URL(firstInitUri, base).toString(), abort.signal),
        };
      }
      if (stopped) return;
      const codec = playlist.codec ?? (pendingInit && codecOf(pendingInit.data));
      if (!codec) throw new Error("The recording does not say which codec it uses.");
      const mimeType = mime(supported(codec));

      const source = new MediaSource();
      objectUrl = URL.createObjectURL(source);
      const opened = once(source, "sourceopen", undefined, abort.signal);
      el.src = objectUrl;
      await opened;
      if (stopped) return;
      // Tell the media element the full playlist length. Without it a Media
      // Source stream has an infinite duration and seeks beyond the buffered
      // range are clamped back to the buffered end.
      const playlistEnd = segments[segments.length - 1].end;
      if (Number.isFinite(playlistEnd) && playlistEnd > 0) source.duration = playlistEnd;

      const buffer = source.addSourceBuffer(mimeType);
      let current = family(codec);
      let lastInitUri: string | undefined;
      let gen = 0;
      let nextIdx = 0;
      let appendedThisGen = 0;
      let autoplayed = false;
      let ended = false;
      let pumping = false;
      let wantPump = false;
      let loadAbort: AbortController | null = null;

      const segmentIndexAt = (t: number): number => {
        for (let i = 0; i < segments.length; i++) if (segments[i].end > t + 1e-3) return i;
        return segments.length - 1;
      };

      const bufferedAt = (t: number): boolean => {
        const b = buffer.buffered;
        for (let i = 0; i < b.length; i++) {
          if (t >= b.start(i) - 0.05 && t <= b.end(i) - 0.05) return true;
        }
        return false;
      };

      const bufferedAhead = (t: number): number => {
        const b = buffer.buffered;
        for (let i = 0; i < b.length; i++) {
          if (t >= b.start(i) - 0.05 && t <= b.end(i) + 0.05) return Math.max(0, b.end(i) - t);
        }
        for (let i = 0; i < b.length; i++) {
          if (b.start(i) > t) return Math.max(0, b.end(i) - t);
        }
        return 0;
      };

      // append writes one chunk and waits until the buffer has taken it.
      const append = async (data: Uint8Array<ArrayBuffer>) => {
        for (;;) {
          if (stopped) return;
          await idle(buffer, abort.signal);
          await trim(buffer, el, abort.signal);
          try {
            if (stopped) return;
            buffer.appendBuffer(data);
            await once(buffer, "updateend", "error", abort.signal);
            return;
          } catch (e) {
            if (stopped) return;
            if (e instanceof Error && e.name === "AbortError") throw e;
            if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
            await drop(buffer, el, abort.signal);
          }
        }
      };

      const fetchInit = async (uri: string, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> => {
        if (pendingInit && pendingInit.uri === uri) {
          const data = pendingInit.data;
          pendingInit = undefined;
          return data;
        }
        return fetchBytes(new URL(uri, base).toString(), signal);
      };

      const pump = () => {
        if (pumping) {
          wantPump = true;
          return;
        }
        pumping = true;
        wantPump = false;
        const myGen = gen;
        const ctrl = new AbortController();
        loadAbort = ctrl;
        const linkAbort = () => ctrl.abort();
        abort.signal.addEventListener("abort", linkAbort, { once: true });
        const finish = () => {
          abort.signal.removeEventListener("abort", linkAbort);
          if (loadAbort === ctrl) loadAbort = null;
          pumping = false;
          if (wantPump && !stopped) {
            wantPump = false;
            pump();
          }
        };
        void (async () => {
          try {
            while (!stopped && myGen === gen) {
              if (nextIdx >= segments.length) {
                if (!ended) {
                  await idle(buffer, abort.signal);
                  if (!stopped && source.readyState === "open") source.endOfStream();
                  ended = true;
                }
                break;
              }
              const playhead = el.currentTime || 0;
              // Stop reading ahead while enough video is already buffered.
              if (appendedThisGen > 0 && bufferedAhead(playhead) >= LOOKAHEAD) break;
              const seg = segments[nextIdx];
              // The playhead moved past what is next in line: start from it.
              if (seg.end <= playhead - 0.5) {
                const target = segmentIndexAt(playhead);
                if (target === nextIdx) break;
                nextIdx = target;
                appendedThisGen = 0;
                continue;
              }
              if (seg.initUri && seg.initUri !== lastInitUri) {
                const data = await fetchInit(seg.initUri, ctrl.signal);
                if (stopped || myGen !== gen) return;
                if (seg.initDiscontinuity) {
                  // Another recording: its init segment may carry another codec.
                  const nextCodec = codecOf(data);
                  if (nextCodec && family(nextCodec) !== current) {
                    await idle(buffer, abort.signal);
                    buffer.changeType(mime(supported(nextCodec)));
                    current = family(nextCodec);
                  }
                }
                await append(data);
                if (stopped || myGen !== gen) return;
                lastInitUri = seg.initUri;
              }
              const data = await fetchBytes(new URL(seg.uri, base).toString(), ctrl.signal);
              if (stopped || myGen !== gen) return;
              await append(data);
              if (stopped || myGen !== gen) return;
              nextIdx++;
              appendedThisGen++;
              if (!autoplayed) {
                autoplayed = true;
                setState("ready");
                el.play().catch(() => {});
              }
            }
          } catch (e) {
            if (stopped || myGen !== gen) return;
            if (e instanceof Error && e.name === "AbortError") return;
            fail(e);
          } finally {
            finish();
          }
        })();
      };

      // restart moves the loader to the fragment at time t, aborting whatever
      // was in flight. Already buffered times are left alone.
      const restart = (t: number) => {
        const target = Math.max(0, Number.isFinite(t) ? t : 0);
        if (bufferedAt(target)) return;
        gen++;
        loadAbort?.abort();
        ended = false;
        nextIdx = segmentIndexAt(target);
        appendedThisGen = 0;
        wantPump = true;
        pump();
      };

      const onSeeking = () => {
        if (stopped) return;
        clearBuffering();
        restart(el.currentTime || 0);
      };
      const onTimeUpdate = () => {
        if (stopped || pumping || ended) return;
        if (bufferedAhead(el.currentTime || 0) < LOOKAHEAD) pump();
      };
      el.addEventListener("seeking", onSeeking);
      el.addEventListener("seeked", onSeeking);
      el.addEventListener("timeupdate", onTimeUpdate);

      const stopLoad = () => {
        el.removeEventListener("seeking", onSeeking);
        el.removeEventListener("seeked", onSeeking);
        el.removeEventListener("timeupdate", onTimeUpdate);
      };
      abort.signal.addEventListener("abort", stopLoad, { once: true });

      // Start at the current playhead, which is where a pending seek left it.
      nextIdx = segmentIndexAt(el.currentTime || 0);
      pump();
    };

    run().catch(fail);
    return cleanup;
  }, [src, turn]);

  const reload = useCallback(() => {
    setError(undefined);
    setTurn((n) => n + 1);
  }, []);

  return { videoRef, state, error, buffering, turn, reload };
}
