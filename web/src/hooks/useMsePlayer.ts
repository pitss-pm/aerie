import { useEffect, useRef } from "react";
import type { StreamStats } from "../lib/live";

export type MsePlayerOptions = {
  // paused keeps the last frame on screen and closes the stream.
  paused?: boolean;
  // reloadKey reconnects the stream when it changes.
  reloadKey?: number;
  // onStats receives one sample a second while the stream is active.
  onStats?: (stats: StreamStats) => void;
};

type MediaSourceLike = {
  addEventListener(type: string, cb: () => void, options?: AddEventListenerOptions): void;
  addSourceBuffer?(mime: string): SourceBuffer;
  readyState?: string;
  endOfStream?(): void;
};

export type MediaSourceCtor = {
  new (): MediaSourceLike;
  isTypeSupported?: (type: string) => boolean;
};

type ManagedWindow = Window & {
  ManagedMediaSource?: MediaSourceCtor;
  MediaSource?: MediaSourceCtor;
  WebKitMediaSource?: MediaSourceCtor;
};

// VIDEO_CODECS are the codecs the UI is willing to ask for, most preferred
// first. The server checks only the family (avc1/hvc1) and muxes the camera's
// own stream when it matches.
export const VIDEO_CODECS = [
  "avc1.640029",
  "avc1.64002a",
  "avc1.640033",
  "avc1.640028",
  "avc1.4d4028",
  "avc1.42e01e",
  "hvc1.1.6.L153.B0",
];

const MAX_QUEUE_CHUNKS = 120;
const WATCHDOG_MS = 8000;
const STALL_MS = 5000;
const NOT_SENDING_RETRY_MS = 5000;
// NOT_SENDING is the server's answer for a camera that delivers nothing. It
// passes by itself, so the player keeps asking.
export const NOT_SENDING = "the camera is not sending video";

// pickMediaSourceCtor prefers ManagedMediaSource (Safari/iOS) and falls back
// to MediaSource. It returns null where MSE does not exist.
export function pickMediaSourceCtor(win: Window = window): MediaSourceCtor | null {
  const w = win as ManagedWindow;
  return w.ManagedMediaSource ?? w.MediaSource ?? w.WebKitMediaSource ?? null;
}

// negotiateCodecs keeps only the codecs the browser's media source accepts.
export function negotiateCodecs(ctor: MediaSourceCtor, win: Window = window): string[] {
  const fallback = (win as ManagedWindow).MediaSource;
  const supports = ctor.isTypeSupported ?? fallback?.isTypeSupported;
  if (typeof supports !== "function") return [...VIDEO_CODECS];
  const check = supports.bind(ctor.isTypeSupported ? ctor : fallback ?? ctor);
  return VIDEO_CODECS.filter((codec) => {
    try {
      return check(`video/mp4; codecs="${codec}"`) === true;
    } catch {
      return false;
    }
  });
}

// useMsePlayer plays a camera's live stream in the returned video element.
// The server sends fragmented MP4 over a websocket and the browser plays it
// with Media Source Extensions. It reconnects with bounded backoff on
// transport closes, stops reconnecting on a server error, and drops old
// buffered video so memory stays bounded. onState hears "connecting", "live"
// (only once frames arrive), "reconnecting", "paused" or "error" (with the
// server's message as detail).
export function useMsePlayer(
  camera: string,
  onState?: (state: string, detail?: string) => void,
  options: MsePlayerOptions = {},
) {
  const video = useRef<HTMLVideoElement>(null);
  const { paused = false, reloadKey = 0, onStats } = options;
  // Keep callbacks out of the effect's dependencies so inline functions do
  // not reopen the stream on every render.
  const stateRef = useRef(onState);
  const statsRef = useRef(onStats);
  useEffect(() => {
    stateRef.current = onState;
  }, [onState]);
  useEffect(() => {
    statsRef.current = onStats;
  }, [onStats]);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (paused) {
      try {
        el.pause();
      } catch {
        /* jsdom and old browsers have no media pipeline */
      }
      stateRef.current?.("paused");
      return;
    }

    const ctor = pickMediaSourceCtor();
    if (!ctor) {
      stateRef.current?.("error", "Live video is not supported in this browser");
      return;
    }
    const codecs = negotiateCodecs(ctor);
    if (codecs.length === 0) {
      stateRef.current?.("error", "This browser cannot play the camera's video format");
      return;
    }
    const codecList = codecs.join(",");

    let stopped = false;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    let statsTimer: ReturnType<typeof setInterval> | undefined;
    let objectUrl: string | undefined;
    let buffer: SourceBuffer | null = null;
    let queue: Uint8Array<ArrayBuffer>[] = [];
    let fatal = false;
    let live = false;
    let attempt = 0;
    let totalBytes = 0;
    let lastBytes = 0;
    let lastBytesAt = performance.now();

    stateRef.current?.("connecting");

    const clearWatchdog = () => {
      if (watchdog !== undefined) {
        clearTimeout(watchdog);
        watchdog = undefined;
      }
    };
    const clearStall = () => {
      if (stallTimer !== undefined) {
        clearTimeout(stallTimer);
        stallTimer = undefined;
      }
    };

    const releaseSource = () => {
      buffer = null;
      if (objectUrl) {
        try {
          URL.revokeObjectURL?.(objectUrl);
        } catch {
          /* ignore */
        }
        objectUrl = undefined;
      }
      try {
        if ((el as HTMLVideoElement & { srcObject?: MediaProvider | null }).srcObject) {
          (el as HTMLVideoElement & { srcObject?: MediaProvider | null }).srcObject = null;
        }
        el.removeAttribute("src");
      } catch {
        /* ignore */
      }
    };

    const detachSocket = () => {
      const old = ws;
      ws = null;
      if (!old) return;
      old.onopen = null;
      old.onmessage = null;
      old.onclose = null;
      old.onerror = null;
      try {
        old.close();
      } catch {
        /* ignore */
      }
    };

    const fail = (message: string) => {
      if (stopped) return;
      fatal = true;
      clearWatchdog();
      clearStall();
      queue = [];
      stateRef.current?.("error", message);
      releaseSource();
      if (ws) {
        const old = ws;
        ws = null;
        old.onopen = null;
        old.onmessage = null;
        old.onerror = null;
        try {
          old.close();
        } catch {
          /* ignore */
        }
      }
    };

    // wait clears the picture and asks again later.
    const wait = () => {
      if (stopped || fatal) return;
      clearWatchdog();
      clearStall();
      queue = [];
      live = false;
      detachSocket();
      releaseSource();
      try {
        el.load(); // drop the last frame
      } catch {
        /* jsdom has no media pipeline */
      }
      stateRef.current?.("error", "The camera is not sending video");
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        if (!stopped && !fatal) open();
      }, NOT_SENDING_RETRY_MS);
    };

    const markLive = () => {
      if (stopped || fatal || live) return;
      live = true;
      attempt = 0;
      stateRef.current?.("live");
    };

    const push = () => {
      if (stopped || fatal || !buffer || buffer.updating || queue.length === 0) return;
      const chunk = queue.shift()!;
      try {
        buffer.appendBuffer(chunk as unknown as BufferSource);
      } catch (e) {
        if (e instanceof DOMException && e.name === "QuotaExceededError") {
          queue.splice(0, Math.max(0, queue.length - 2));
          return;
        }
        if (e instanceof DOMException && e.name === "InvalidStateError") return;
        fail("The browser cannot play this stream");
      }
    };

    const trim = () => {
      if (!buffer || buffer.updating) return;
      try {
        if (!el.buffered || el.buffered.length === 0) return;
        const end = el.buffered.end(el.buffered.length - 1);
        if (end - el.currentTime > 30) buffer.remove(el.currentTime - 3, end - 20);
      } catch {
        /* removed at the next chance */
      }
    };

    const scheduleReconnect = () => {
      if (stopped || fatal) return;
      clearWatchdog();
      clearStall();
      stateRef.current?.("reconnecting");
      const delay = Math.min(10000, 2000 * 2 ** Math.min(attempt, 3));
      attempt += 1;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        if (!stopped && !fatal) open();
      }, delay);
    };

    const stall = (message: string) => {
      if (stopped || fatal) return;
      clearWatchdog();
      clearStall();
      if (attempt >= 2) {
        fail(message);
        return;
      }
      live = false;
      releaseSource();
      detachSocket();
      scheduleReconnect();
    };

    const armWatchdog = () => {
      clearWatchdog();
      if (stopped || fatal) return;
      watchdog = setTimeout(() => stall("The stream stopped responding"), WATCHDOG_MS);
    };

    const startSource = (mime: string) => {
      if (stopped || fatal) return;
      releaseSource();
      let media: MediaSourceLike;
      try {
        media = new ctor();
      } catch {
        fail("The browser cannot play this stream");
        return;
      }
      const isManaged = typeof (window as ManagedWindow).ManagedMediaSource !== "undefined" && ctor === (window as ManagedWindow).ManagedMediaSource;
      try {
        if (isManaged) {
          (el as HTMLVideoElement & { disableRemotePlayback?: boolean }).disableRemotePlayback = true;
          (el as HTMLVideoElement & { srcObject?: MediaProvider | null }).srcObject = media as unknown as MediaProvider;
        } else {
          objectUrl = URL.createObjectURL(media as unknown as Blob);
          el.src = objectUrl;
        }
      } catch {
        fail("The browser cannot play this stream");
        return;
      }
      media.addEventListener(
        "sourceopen",
        () => {
          if (stopped || fatal) return;
          try {
            if (typeof media.addSourceBuffer !== "function") throw new Error("addSourceBuffer is missing");
            const sb = media.addSourceBuffer(mime);
            buffer = sb;
            sb.addEventListener("updateend", () => {
              if (stopped || fatal) return;
              markLive();
              push();
              trim();
            });
            try {
              const played = el.play();
              if (played && typeof played.catch === "function") played.catch(() => {});
            } catch {
              /* autoplay may be refused until the user interacts */
            }
            push();
          } catch {
            fail("The browser cannot play this stream");
          }
        },
        { once: true },
      );
    };

    const open = () => {
      if (stopped || fatal) return;
      releaseSource();
      queue = [];
      live = false;
      const socket = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/live/mse/api/ws?src=" +
          encodeURIComponent(camera),
      );
      ws = socket;
      socket.binaryType = "arraybuffer";
      socket.onopen = () => {
        if (ws !== socket || stopped || fatal) return;
        socket.send(JSON.stringify({ type: "mse", value: codecList }));
        armWatchdog();
      };
      socket.onmessage = (e) => {
        if (ws !== socket || stopped || fatal) return;
        armWatchdog();
        if (typeof e.data === "string") {
          let m: { type?: unknown; value?: unknown };
          try {
            m = JSON.parse(e.data) as { type?: unknown; value?: unknown };
          } catch {
            return;
          }
          if (!m || typeof m !== "object") return;
          if (m.type === "mse" && typeof m.value === "string") {
            if (attempt > 0) attempt = 0;
            startSource(m.value);
          } else if (m.type === "error" && m.value === NOT_SENDING) {
            wait();
          } else if (m.type === "error") {
            fail(typeof m.value === "string" && m.value ? m.value : "The stream reported an error");
          }
          return;
        }
        if (e.data instanceof ArrayBuffer) {
          totalBytes += e.data.byteLength;
          queue.push(new Uint8Array(e.data));
        } else if (ArrayBuffer.isView(e.data)) {
          const view = e.data as ArrayBufferView;
          totalBytes += view.byteLength;
          const copy = new Uint8Array(view.byteLength);
          copy.set(new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength));
          queue.push(copy);
        } else {
          return;
        }
        if (queue.length > MAX_QUEUE_CHUNKS) queue.splice(0, queue.length - MAX_QUEUE_CHUNKS);
        push();
      };
      socket.onclose = () => {
        if (ws !== socket || stopped || fatal) return;
        ws = null;
        releaseSource();
        scheduleReconnect();
      };
      socket.onerror = () => {
        if (ws !== socket) return;
        try {
          socket.close();
        } catch {
          /* ignore */
        }
      };
    };

    const onLoaded = () => markLive();
    const onPlaying = () => {
      clearStall();
      markLive();
    };
    const onWaiting = () => {
      if (stopped || fatal || !live) return;
      clearStall();
      stallTimer = setTimeout(() => stall("The stream stalled"), STALL_MS);
    };
    el.addEventListener("loadeddata", onLoaded);
    el.addEventListener("canplay", onLoaded);
    el.addEventListener("playing", onPlaying);
    el.addEventListener("waiting", onWaiting);
    el.addEventListener("stalled", onWaiting);

    const emitStats = () => {
      const callback = statsRef.current;
      if (!callback || stopped) return;
      const now = performance.now();
      const seconds = Math.max(0.001, (now - lastBytesAt) / 1000);
      const bandwidth = Math.max(0, (totalBytes - lastBytes) / seconds);
      lastBytes = totalBytes;
      lastBytesAt = now;
      let totalFrames = 0;
      let droppedFrames = 0;
      try {
        const quality =
          typeof el.getVideoPlaybackQuality === "function"
            ? el.getVideoPlaybackQuality()
            : undefined;
        totalFrames = Number(quality?.totalVideoFrames) || 0;
        droppedFrames = Number(quality?.droppedVideoFrames) || 0;
      } catch {
        /* quality API can be missing or throw in headless browsers */
      }
      const decodedFrames = Math.max(0, totalFrames - droppedFrames);
      let latency = 0;
      try {
        if (el.buffered && el.buffered.length > 0) {
          latency = Math.max(0, el.buffered.end(el.buffered.length - 1) - (el.currentTime || 0));
        }
      } catch {
        /* ignore */
      }
      callback({
        streamType: "MSE",
        bandwidth,
        totalBytes,
        totalFrames,
        droppedFrames,
        decodedFrames,
        droppedFrameRate: totalFrames > 0 ? droppedFrames / totalFrames : 0,
        latency,
        width: el.videoWidth || 0,
        height: el.videoHeight || 0,
      });
    };
    statsTimer = setInterval(emitStats, 1000);

    open();

    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      clearWatchdog();
      clearStall();
      if (statsTimer !== undefined) clearInterval(statsTimer);
      el.removeEventListener("loadeddata", onLoaded);
      el.removeEventListener("canplay", onLoaded);
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("waiting", onWaiting);
      el.removeEventListener("stalled", onWaiting);
      detachSocket();
      releaseSource();
    };
  }, [camera, paused, reloadKey]);

  return video;
}
