// useFullscreen toggles the browser's fullscreen mode for one element. It
// supports the standard API and the webkit/moz/ms prefixes, F11, and holds a
// screen wake lock while the element is fullscreen.
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  mozFullScreenElement?: Element | null;
  mozCancelFullScreen?: () => Promise<void> | void;
  msFullscreenElement?: Element | null;
  msExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

type WakeLockSentinel = {
  release?: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
};

type WakeLockNavigator = Navigator & {
  wakeLock?: { request?: (type: string) => Promise<WakeLockSentinel> };
};

const FULLSCREEN_EVENTS = [
  "fullscreenchange",
  "webkitfullscreenchange",
  "mozfullscreenchange",
  "MSFullscreenChange",
];
const ERROR_EVENTS = ["fullscreenerror", "webkitfullscreenerror", "mozfullscreenerror", "MSFullscreenError"];

export const FULLSCREEN_ERROR = "Fullscreen is not available";

// fullscreenElement returns whichever fullscreen element the browser exposes.
export function fullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as FullscreenDoc;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.mozFullScreenElement ?? doc.msFullscreenElement ?? null;
}

// fullscreenSupported is true when the browser has a request and an exit call.
export function fullscreenSupported(): boolean {
  if (typeof document === "undefined" || !document.documentElement) return false;
  const el = document.documentElement as FullscreenElement;
  const doc = document as FullscreenDoc;
  const canEnter = !!(el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen);
  const canExit = !!(doc.exitFullscreen || doc.webkitExitFullscreen || doc.mozCancelFullScreen || doc.msExitFullscreen);
  return canEnter && canExit;
}

export type FullscreenOptions = {
  // f11 controls whether the F11 key toggles fullscreen for this hook. The
  // page turns it off while a dialog owns the keyboard.
  f11?: boolean;
};

// useScreenWakeLock holds a screen wake lock while active is true, when the
// browser supports it, and releases it as soon as active turns false.
export function useScreenWakeLock(active: boolean): void {
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const release = () => {
      try {
        wakeLock.current?.release?.();
      } catch {
        /* already released */
      }
      wakeLock.current = null;
    };
    try {
      const nav = navigator as WakeLockNavigator;
      const pending = nav.wakeLock?.request?.("screen");
      if (pending && typeof pending.then === "function") {
        pending
          .then((sentinel) => {
            if (cancelled) {
              try {
                sentinel?.release?.();
              } catch {
                /* ignore */
              }
            } else {
              wakeLock.current = sentinel;
            }
          })
          .catch(() => {});
      }
    } catch {
      /* wake lock is optional */
    }
    return () => {
      cancelled = true;
      release();
    };
  }, [active]);
}

export function useFullscreen(target: RefObject<HTMLElement | null>, options: FullscreenOptions = {}) {
  const { f11 = true } = options;
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState<string>();
  const [supported] = useState(fullscreenSupported);

  useEffect(() => {
    const update = () => setFullscreen(!!target.current && fullscreenElement() === target.current);
    const onError = () => setError(FULLSCREEN_ERROR);
    for (const name of FULLSCREEN_EVENTS) document.addEventListener(name, update);
    for (const name of ERROR_EVENTS) document.addEventListener(name, onError);
    update();
    return () => {
      for (const name of FULLSCREEN_EVENTS) document.removeEventListener(name, update);
      for (const name of ERROR_EVENTS) document.removeEventListener(name, onError);
    };
  }, [target]);

  // Hold a screen wake lock while the element is fullscreen, when supported.
  useScreenWakeLock(fullscreen);

  const enter = useCallback(() => {
    const el = target.current as FullscreenElement | null;
    if (!el) return;
    setError(undefined);
    try {
      let pending: Promise<void> | void | undefined;
      if (el.requestFullscreen) pending = el.requestFullscreen();
      else if (el.webkitRequestFullscreen) pending = el.webkitRequestFullscreen();
      else if (el.mozRequestFullScreen) pending = el.mozRequestFullScreen();
      else if (el.msRequestFullscreen) pending = el.msRequestFullscreen();
      else {
        setError(FULLSCREEN_ERROR);
        return;
      }
      Promise.resolve(pending).catch(() => setError(FULLSCREEN_ERROR));
    } catch {
      setError(FULLSCREEN_ERROR);
    }
  }, [target]);

  const exit = useCallback(() => {
    const doc = document as FullscreenDoc;
    try {
      let pending: Promise<void> | void | undefined;
      if (doc.exitFullscreen) pending = doc.exitFullscreen();
      else if (doc.webkitExitFullscreen) pending = doc.webkitExitFullscreen();
      else if (doc.mozCancelFullScreen) pending = doc.mozCancelFullScreen();
      else if (doc.msExitFullscreen) pending = doc.msExitFullscreen();
      else return;
      Promise.resolve(pending).catch(() => setError(FULLSCREEN_ERROR));
    } catch {
      setError(FULLSCREEN_ERROR);
    }
  }, []);

  const toggle = useCallback(() => {
    if (target.current && fullscreenElement() === target.current) exit();
    else enter();
  }, [enter, exit, target]);

  useEffect(() => {
    if (!f11) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F11" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [f11, toggle]);

  return { fullscreen, supportsFullScreen: supported, error, enter, exit, toggle };
}
