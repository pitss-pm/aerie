import { useCallback, useEffect, useRef, useState } from "react";

export type PollingOptions = {
  /** Do not poll while the tab is hidden; refresh at once when it is shown again. */
  pauseWhenHidden?: boolean;
  /** Wait for each load to settle before scheduling the next one, so requests never overlap. */
  serial?: boolean;
};

// usePolling loads data now and every `every` milliseconds (0 loads once),
// keeping the last value while it reloads. `load` must be stable.
// With `serial` the next poll is scheduled only after the last one settles, so
// requests never overlap and a manual reload waits for an in-flight load; with
// `pauseWhenHidden` (the default for repeated polls) polling stops while the
// tab is hidden and resumes at once when it becomes visible again.
// `loading` is true only until the first load settles; `reloading` is true
// while a load started by `reload()` is pending, so a refresh button can spin
// without changing the initial skeleton.
export function usePolling<T>(load: () => Promise<T>, every = 0, options: PollingOptions = {}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const reloadRef = useRef<() => void>(() => {});
  const pauseWhenHidden = options.pauseWhenHidden ?? every > 0;
  const serial = !!options.serial;

  useEffect(() => {
    let here = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    let inFlight = 0;
    let seq = 0;
    let manualRuns = 0;
    let queuedReload = false;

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

    const reloadDone = () => {
      if (manualRuns === 0 && !queuedReload) setReloading(false);
    };

    // Only the answer to the most recently started load is applied, so a slow
    // older response can never overwrite newer data or an error.
    const fetchOnce = (manual: boolean): Promise<void> => {
      const id = ++seq;
      inFlight += 1;
      if (manual) manualRuns += 1;
      return load()
        .then((v) => {
          if (!here || id !== seq) return;
          setData(v);
          setError(undefined);
        })
        .catch((e: Error) => {
          if (!here || id !== seq) return;
          setError(e.message);
        })
        .finally(() => {
          inFlight -= 1;
          if (!here) return;
          setLoading(false);
          if (manual) {
            manualRuns -= 1;
            reloadDone();
          }
        });
    };

    // --- Serial loop: at most one load in flight, next poll scheduled after it settles.
    const serialStep = () => {
      timer = undefined;
      if (stopped) return;
      if (hidden()) {
        if (every > 0) timer = setTimeout(serialStep, every);
        return;
      }
      if (inFlight > 0) {
        if (every > 0) timer = setTimeout(serialStep, every);
        return;
      }
      serialRun(false);
    };
    const serialRun = (manual: boolean) => {
      clearTimer();
      if (stopped) return;
      if (hidden()) {
        if (manual) {
          manualRuns = Math.max(0, manualRuns - 1);
          reloadDone();
        }
        if (every > 0) timer = setTimeout(serialStep, every);
        return;
      }
      void fetchOnce(manual).then(() => {
        if (!here || stopped) return;
        if (queuedReload) {
          queuedReload = false;
          serialRun(true);
          return;
        }
        if (every > 0) timer = setTimeout(serialStep, every);
      });
    };
    const serialReload = () => {
      if (stopped) return;
      setReloading(true);
      if (hidden()) {
        setReloading(false);
        return;
      }
      if (inFlight > 0) {
        queuedReload = true;
        return;
      }
      serialRun(true);
    };

    // --- Non-serial loop: the original fixed interval behaviour.
    const nonSerialRun = (manual: boolean) => {
      if (stopped) return;
      if (hidden()) {
        if (manual) {
          manualRuns = Math.max(0, manualRuns - 1);
          reloadDone();
        }
        return;
      }
      void fetchOnce(manual);
    };
    const nonSerialStart = () => {
      if (every <= 0) {
        nonSerialRun(false);
        return;
      }
      nonSerialRun(false);
      interval = setInterval(() => nonSerialRun(false), every);
    };
    const nonSerialReload = () => {
      if (stopped) return;
      setReloading(true);
      if (hidden()) {
        setReloading(false);
        return;
      }
      if (every <= 0) {
        nonSerialRun(true);
        return;
      }
      clearTimer();
      nonSerialRun(true);
      interval = setInterval(() => nonSerialRun(false), every);
    };

    const start = () => {
      if (serial) {
        if (every <= 0) serialRun(false);
        else serialStep();
      } else {
        nonSerialStart();
      }
    };
    const onVisible = () => {
      if (stopped || !pauseWhenHidden || hidden()) return;
      clearTimer();
      if (serial && inFlight > 0) return; // let the in-flight load settle first
      start();
    };
    const onReload = serial ? serialReload : nonSerialReload;

    reloadRef.current = onReload;
    start();
    if (pauseWhenHidden && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      stopped = true;
      here = false;
      reloadRef.current = () => {};
      clearTimer();
      if (manualRuns > 0 || queuedReload) setReloading(false);
      if (pauseWhenHidden && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [load, every, pauseWhenHidden, serial]);

  const reload = useCallback(() => reloadRef.current(), []);
  return { data, error, loading, reloading, reload };
}
