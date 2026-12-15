"use client";

import { useCallback, useState } from "react";

/** One request at a time: its result, whether it is running and why it failed. */
export function useRequest<T>() {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (call: () => Promise<T>) => {
    setLoading(true);
    setError(null);
    setData(null);
    try {
      setData(await call());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const clear = useCallback(() => setData(null), []);
  return { data, loading, error, run, clear };
}
