import { useEffect, useState } from "react";
import { mergeCandles } from "../../lib/trading/chart";
import type { ChartInterval } from "../../lib/trading/chart-intervals";
import type { Candle, Environment } from "../../lib/trading/types";

export const visibleBars = 118;
export type ChartView = { nearStart: boolean; end: number | null };

// The parent is keyed by feed, symbol and interval. Keep candles that roll off the live
// snapshot so a refresh doesn't move the dates under a historical viewport.
export function useChartHistory(symbol: string, environment: Environment, live: Candle[], interval: ChartInterval) {
  const [data, setData] = useState(live);
  const [view, setView] = useState<ChartView>({ nearStart: false, end: null });
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setData(previous => mergeCandles(previous, live, interval.ms).slice(-6500));
  }, [live, interval]);

  const first = data[0]?.start;
  const needsHistory = data.length >= 2 && data.length < 6000 && view.nearStart;
  useEffect(() => {
    if (!needsHistory || !first) {
      setStatus("idle");
      return;
    }
    const controller = new AbortController();
    async function load() {
      setStatus("loading");
      try {
        const query = new URLSearchParams({ symbol, environment, interval: interval.label, before: String(first) });
        const response = await fetch(`/api/market-history?${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error("History unavailable");
        const page: Candle[] = await response.json();
        if (controller.signal.aborted) return;
        setView(current => ({ ...current, nearStart: false }));
        setData(previous => mergeCandles(page, previous, interval.ms));
        setStatus("idle");
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }
    void load();
    return () => controller.abort();
  }, [needsHistory, first, symbol, environment, interval, retry]);
  return { data, end: view.end, setView, status, retry: () => setRetry(n => n + 1) };
}
