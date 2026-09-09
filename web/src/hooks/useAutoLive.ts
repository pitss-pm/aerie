// useAutoLive decides whether a tile should play live video or show a still.
// When motion is detected the stream goes live at once; when motion stops the
// stream stays live for a short grace period and then falls back to stills.
// Without overview data yet the stream is assumed live, and once the first
// overview says there is no motion it goes back to stills without the grace.
import { useEffect, useRef, useState } from "react";

export const AUTO_LIVE_GRACE_MS = 15000;

export function useAutoLive(motion: boolean | undefined, enabled = true, graceMs = AUTO_LIVE_GRACE_MS): boolean {
  const wantsLive = !enabled || motion !== false;
  const motionOn = enabled && motion === true;
  const [live, setLive] = useState(wantsLive);
  const previousMotion = useRef(motionOn);

  useEffect(() => {
    const wasOn = previousMotion.current;
    previousMotion.current = motionOn;
    if (!enabled || motion !== false) {
      setLive(true);
      return;
    }
    if (!wasOn) {
      setLive(false);
      return;
    }
    const timer = setTimeout(() => setLive(false), graceMs);
    return () => clearTimeout(timer);
  }, [enabled, motion, motionOn, graceMs]);

  return wantsLive || live;
}
