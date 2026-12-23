// Browser visibility helpers: a page in a hidden tab and tiles scrolled out of
// view should not keep polls, websockets or still-image timers running.
import { useEffect, useState } from "react";
import type { RefObject } from "react";

const currentlyVisible = () => (typeof document === "undefined" ? true : document.visibilityState !== "hidden");

// useDocumentVisible is true while the tab is shown and changes on
// visibilitychange.
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(currentlyVisible);

  useEffect(() => {
    const update = () => setVisible(currentlyVisible());
    document.addEventListener("visibilitychange", update);
    update();
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  return visible;
}

// useInView watches one element with an IntersectionObserver. It starts true
// and stays true where IntersectionObserver is missing, so old browsers keep
// playing the visible wall. Leaving the view is only reported after lingerMs, so
// that scrolling past and back does not tear anything down.
export function useInView(ref: RefObject<Element | null>, threshold = 0.5, lingerMs = 0): boolean {
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        clearTimeout(leaving);
        if (entry.isIntersecting || lingerMs <= 0) setInView(entry.isIntersecting);
        else leaving = setTimeout(() => setInView(false), lingerMs);
      },
      { threshold },
    );
    observer.observe(el);
    return () => {
      clearTimeout(leaving);
      observer.disconnect();
    };
  }, [ref, threshold, lingerMs]);

  return inView;
}
