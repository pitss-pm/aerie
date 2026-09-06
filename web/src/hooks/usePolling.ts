import { useCallback, useEffect, useState } from "react";

export type PollingOptions = {
  /** Do not poll while the tab is hidden; refresh at once when it is shown again. */
  pauseWhenHidden?: boolean;
  /** Wait for each load to settle before scheduling the next one, so requests never overlap. */
  serial?: boolean;
};

// usePolling loads data now and every `every` milliseconds (0 loads once),
// keeping the last value while it reloads. `load` must be stable.
// With `serial` the next poll is scheduled only after the last one settles;
// with `pauseWhenHidden` (the default for repeated polls) polling stops while
// the tab is hidden and resumes at once when it becomes visible again.
export function usePolling<T>(load: () => Promise<T>, every = 0, options: PollingOptions = {}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [turn, setTurn] = useState(0);
  const pauseWhenHidden = options.pauseWhenHidden ?? every > 0;
  const serial = !!options.serial;

  useEffect(() => {
    let here = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (interval !== undefined) {
        clearInterval(interval);
        interval = undefined;
      }
    };
    const hidden = () => pauseWhenHidden && typeof document !== "undefined" && document.hidden;
    const run = (then?: () => void) => {
      if (hidden()) {
        if (then) then();
        return;
      }
      load()
        .then((v) => here && (setData(v), setError(undefined)))
        .catch((e: Error) => here && setError(e.message))
        .finally(() => {
          if (here) setLoading(false);
          if (here && then) then();
        });
    };
    const step = () => {
      timer = undefined;
      if (stopped) return;
      if (hidden()) {
        timer = setTimeout(step, every);
        return;
      }
      run(() => {
        if (here) timer = setTimeout(step, every);
      });
    };
    const start = () => {
      if (every <= 0) {
        run();
        return;
      }
      if (serial) {
        step();
        return;
      }
      run();
      interval = setInterval(() => run(), every);
    };
    const onVisible = () => {
      if (stopped || !pauseWhenHidden || hidden()) return;
      clearTimer();
      start();
    };
    start();
    if (pauseWhenHidden && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      stopped = true;
      here = false;
      clearTimer();
      if (pauseWhenHidden && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [load, every, turn, pauseWhenHidden, serial]);

  const reload = useCallback(() => setTurn((n) => n + 1), []);
  return { data, error, loading, reload };
}
