// Playback keyboard shortcuts, following the reference player: Space or K
// plays/pauses, ArrowLeft/Right seek 10 seconds, ArrowUp/Down seek 1 second,
// M mutes and F toggles fullscreen. Typing in form controls, the timeline
// slider's own keys and open dialogs are left alone.

import { useEffect, useRef } from "react";

export type PlaybackShortcutHandlers = {
  /** Playback keys only act while a clip is loaded. */
  enabled?: boolean;
  onTogglePlay?: () => void;
  /** onSeek receives a delta in seconds (positive is forward). */
  onSeek?: (delta: number) => void;
  onToggleMute?: () => void;
  onToggleFullscreen?: () => void;
  onEscape?: () => void;
};

// isTypingTarget tells whether a key event belongs to something else: a form
// control being typed in, the timeline (which has its own arrow/Enter keys),
// or a dialog/popup that is not the player's own fullscreen dialog.
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (target.closest('[contenteditable="true"], [contenteditable=""]')) return true;
  if (target.closest('[role="slider"], .timeline')) return true;
  const dialog = target.closest(
    '[role="dialog"], [role="alertdialog"], .ant-modal, .ant-drawer, .ant-picker-dropdown, .ant-select-dropdown',
  );
  if (dialog && !dialog.hasAttribute("data-playback-player")) return true;
  return false;
}

export function usePlaybackShortcuts(handlers: PlaybackShortcutHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = ref.current;
      if (e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      const key = e.key;
      const playKey = h.enabled && !!h.onTogglePlay;
      const seekKey = h.enabled && !!h.onSeek;
      switch (key) {
        case " ":
        case "Spacebar":
        case "k":
        case "K":
          if (!playKey) return;
          e.preventDefault();
          if (!e.repeat) h.onTogglePlay?.();
          return;
        case "ArrowLeft":
          if (!seekKey) return;
          e.preventDefault();
          h.onSeek?.(-10);
          return;
        case "ArrowRight":
          if (!seekKey) return;
          e.preventDefault();
          h.onSeek?.(10);
          return;
        case "ArrowUp":
          if (!seekKey) return;
          e.preventDefault();
          h.onSeek?.(1);
          return;
        case "ArrowDown":
          if (!seekKey) return;
          e.preventDefault();
          h.onSeek?.(-1);
          return;
        case "m":
        case "M":
          if (!h.enabled || !h.onToggleMute) return;
          e.preventDefault();
          if (!e.repeat) h.onToggleMute?.();
          return;
        case "f":
        case "F":
          if (!h.onToggleFullscreen) return;
          e.preventDefault();
          if (!e.repeat) h.onToggleFullscreen();
          return;
        case "Escape":
          if (!h.onEscape) return;
          e.preventDefault();
          h.onEscape();
          return;
        default:
          return;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
