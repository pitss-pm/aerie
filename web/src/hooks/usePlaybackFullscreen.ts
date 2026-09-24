// usePlaybackFullscreen expands the player with the browser's Fullscreen API
// (including vendor-prefixed variants) and falls back to a fixed overlay
// where the API is unavailable or refused. While expanded it locks page
// scrolling, moves focus into the player dialog, traps Tab and restores focus
// to the toggle when closed.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { FULLSCREEN_ERROR, useScreenWakeLock } from "./useFullscreen";

type FullscreenElement = HTMLElement & {
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitCurrentFullScreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitCancelFullScreen?: () => Promise<void> | void;
  mozCancelFullScreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
};

const CHANGE_EVENTS = ["fullscreenchange", "webkitfullscreenchange", "mozfullscreenchange", "MSFullscreenChange"];
const ERROR_EVENTS = ["fullscreenerror", "webkitfullscreenerror", "mozfullscreenerror", "MSFullscreenError"];

function fullscreenElement(): Element | null {
  const d = document as FullscreenDocument;
  return (
    d.fullscreenElement ??
    d.webkitFullscreenElement ??
    d.webkitCurrentFullScreenElement ??
    d.mozFullScreenElement ??
    d.msFullscreenElement ??
    null
  );
}

function requestFullscreen(el: HTMLElement): (() => Promise<void> | void) | undefined {
  const e = el as FullscreenElement;
  const fn = e.requestFullscreen ?? e.webkitRequestFullscreen ?? e.mozRequestFullScreen ?? e.msRequestFullscreen;
  return fn ? () => fn.call(el) : undefined;
}

function exitFullscreen(): void {
  const d = document as FullscreenDocument;
  const fn =
    d.exitFullscreen ?? d.webkitExitFullscreen ?? d.webkitCancelFullScreen ?? d.mozCancelFullScreen ?? d.msExitFullscreen;
  if (fn) {
    try {
      const result = fn.call(document);
      if (result && typeof (result as Promise<void>).catch === "function") (result as Promise<void>).catch(() => {});
    } catch {
      // ignore: the document was not in fullscreen
    }
  }
}

function focusable(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  return [...nodes].filter((n) => n.getAttribute("aria-hidden") !== "true");
}

export type PlaybackFullscreenOptions = {
  /** The dialog container that receives focus while expanded. */
  dialogRef?: RefObject<HTMLElement | null>;
  /** The toggle button focus returns to when the player closes. */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

export type PlaybackFullscreen = {
  /** expanded is true in browser fullscreen or in the overlay fallback. */
  expanded: boolean;
  /** browserFullscreen is true while the Fullscreen API is active. */
  browserFullscreen: boolean;
  /** error is set when the browser refuses or reports a fullscreen error. */
  error?: string;
  enter: () => void;
  exit: () => void;
  toggle: () => void;
};

export function usePlaybackFullscreen(
  target: RefObject<HTMLElement | null>,
  options: PlaybackFullscreenOptions = {},
): PlaybackFullscreen {
  const [expanded, setExpanded] = useState(false);
  const [browserFullscreen, setBrowserFullscreen] = useState(false);
  const [error, setError] = useState<string>();
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  // wantFullscreen remembers whether the user still wants the player open, so
  // closing it while a fullscreen request is still pending does not reopen it
  // when the browser finishes entering fullscreen.
  const wantFullscreen = useRef(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Hold a screen wake lock while the player is expanded (browser fullscreen
  // or the overlay fallback), matching the shell's fullscreen behaviour so a
  // long recording does not let the device sleep.
  useScreenWakeLock(expanded);

  useEffect(() => {
    const onChange = () => {
      const active = !!target.current && fullscreenElement() === target.current;
      setBrowserFullscreen(active);
      if (active) {
        setError(undefined);
        if (wantFullscreen.current) {
          setExpanded(true);
        } else {
          exitFullscreen();
          setExpanded(false);
        }
      } else {
        wantFullscreen.current = false;
        if (expandedRef.current) setExpanded(false);
      }
    };
    const onError = () => setError(FULLSCREEN_ERROR);
    for (const name of CHANGE_EVENTS) document.addEventListener(name, onChange);
    for (const name of ERROR_EVENTS) document.addEventListener(name, onError);
    return () => {
      for (const name of CHANGE_EVENTS) document.removeEventListener(name, onChange);
      for (const name of ERROR_EVENTS) document.removeEventListener(name, onError);
    };
  }, [target]);

  const enter = useCallback(() => {
    if (expandedRef.current) return;
    wantFullscreen.current = true;
    setError(undefined);
    setExpanded(true);
    const el = target.current;
    const request = el ? requestFullscreen(el) : undefined;
    if (!request) return; // overlay fallback
    try {
      const result = request();
      if (result && typeof result.catch === "function") {
        result.catch(() => {
          // Refused (for example without a user gesture): keep the overlay.
          setError(FULLSCREEN_ERROR);
          setBrowserFullscreen(false);
        });
      }
    } catch {
      setError(FULLSCREEN_ERROR);
      setBrowserFullscreen(false);
    }
  }, [target]);

  const exit = useCallback(() => {
    wantFullscreen.current = false;
    setExpanded(false);
    const el = target.current;
    const active = fullscreenElement();
    if (active && (!el || active === el)) exitFullscreen();
    setBrowserFullscreen(false);
  }, [target]);

  const toggle = useCallback(() => {
    if (expandedRef.current) exit();
    else enter();
  }, [enter, exit]);

  // F11 toggles fullscreen like the shell's Live view. Typing in a form control
  // is left to the browser.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F11" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  // Scroll lock, focus move/trap and focus restore while expanded.
  useEffect(() => {
    if (!expanded) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dialog = optionsRef.current.dialogRef?.current ?? target.current;
    dialog?.focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !dialog) return;
      const items = focusable(dialog);
      if (items.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || active === dialog || !dialog.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      const back = optionsRef.current.returnFocusRef?.current;
      const restore = back && back.isConnected ? back : previousFocus && previousFocus.isConnected ? previousFocus : null;
      restore?.focus({ preventScroll: true });
    };
  }, [expanded, target]);

  return { expanded, browserFullscreen, error, enter, exit, toggle };
}
