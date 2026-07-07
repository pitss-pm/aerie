import { useCallback, useEffect, useState } from "react";

// usePolling loads data now and every `every` milliseconds (0 loads once),
// keeping the last value while it reloads. `load` must be stable.
export function usePolling<T>(load: () => Promise<T>, every = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let here = true;
    const hidden = () => every > 0 && typeof document !== "undefined" && document.hidden;
    const run = () => {
      // Like the static page, polling skips ticks while the tab is hidden.
      if (hidden()) return;
      load()
        .then((v) => here && (setData(v), setError(undefined)))
        .catch((e: Error) => here && setError(e.message))
        .finally(() => here && setLoading(false));
    };
    run();
    const timer = every > 0 ? setInterval(run, every) : undefined;
    const onVisible = () => {
      if (!hidden()) run();
    };
    if (every > 0 && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      here = false;
      clearInterval(timer);
      if (every > 0 && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [load, every, turn]);

  const reload = useCallback(() => setTurn((n) => n + 1), []);
  return { data, error, loading, reload };
}
