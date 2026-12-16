import { useEffect, useState, useSyncExternalStore } from "react";
import type { MarketStream } from "../../lib/trading/market-stream";

export function useFeed(stream: MarketStream) {
  return useSyncExternalStore(stream.subscribe, stream.get, stream.server);
}

// Key the state as well as aborting the request, so a previous account cannot flash on screen.
export function useResource<T>(url?: string, poll = 0) {
  const [result, set] = useState<{ url: string; value?: T; failed?: boolean }>();
  useEffect(() => {
    if (!url) {
      set(undefined);
      return;
    }
    const stop = new AbortController();
    let timer: number;
    const read = async () => {
      let retry = poll;
      try {
        const res = await fetch(url, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(28_000)]) });
        if (!res.ok) throw new Error();
        const value = (await res.json()) as T;
        if (!stop.signal.aborted) set({ url, value });
      } catch {
        retry ||= 60_000;
        if (!stop.signal.aborted) set({ url, failed: true });
      }
      if (!stop.signal.aborted && retry) timer = window.setTimeout(read, retry);
    };
    void read();
    return () => {
      stop.abort();
      window.clearTimeout(timer);
    };
  }, [url, poll]);
  return result?.url === url ? result : undefined;
}
