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
    const run = () =>
      load()
        .then((v) => here && (setData(v), setError(undefined)))
        .catch((e: Error) => here && setError(e.message))
        .finally(() => here && setLoading(false));
    run();
    const timer = every > 0 ? setInterval(run, every) : undefined;
    return () => {
      here = false;
      clearInterval(timer);
    };
  }, [load, every, turn]);

  const reload = useCallback(() => setTurn((n) => n + 1), []);
  return { data, error, loading, reload };
}
