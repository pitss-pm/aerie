import { useCallback, useEffect, useState } from "react";
import type { RefObject } from "react";

// useFullscreen toggles the browser's fullscreen mode for one element. It
// quietly does nothing where the browser does not allow it.
export function useFullscreen(target: RefObject<HTMLElement | null>) {
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const update = () => setFullscreen(!!target.current && document.fullscreenElement === target.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [target]);

  const enter = useCallback(() => {
    const el = target.current;
    if (el?.requestFullscreen) el.requestFullscreen().catch(() => {});
  }, [target]);

  const exit = useCallback(() => {
    if (document.fullscreenElement && document.exitFullscreen) {
      Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
  }, []);

  const toggle = useCallback(() => {
    if (target.current && document.fullscreenElement === target.current) exit();
    else enter();
  }, [enter, exit, target]);

  return { fullscreen, enter, exit, toggle };
}
