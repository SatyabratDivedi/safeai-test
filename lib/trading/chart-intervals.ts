import { intervalMs, type Candle } from "./types.ts";

export const chartIntervals = [
  { label: "5M", bybit: "5", ms: intervalMs },
  { label: "1H", bybit: "60", ms: 60 * 60_000 },
  { label: "4H", bybit: "240", ms: 240 * 60_000 },
  { label: "12H", bybit: "720", ms: 720 * 60_000 },
  { label: "24H", bybit: "D", ms: 1440 * 60_000 },
] as const;

// Chart-only intervals are independent of the worker and snapshot aggregation.
export const displayIntervals = [
  { label: "1M", bybit: "1", ms: 60_000 },
  { label: "3M", bybit: "3", ms: 180_000 },
  chartIntervals[0],
  { label: "15M", bybit: "15", ms: 900_000 },
  { label: "30M", bybit: "30", ms: 1_800_000 },
  ...chartIntervals.slice(1),
] as const;
export type ChartInterval = typeof displayIntervals[number];

// Snapshots contain contiguous, closed five-minute bars. Skip any truncated
// first bucket, but retain the developing candle at the right edge.
export function chartCandles(snapshot: Candle[], duration: number) {
  if (duration === intervalMs) return snapshot;
  const result: Candle[] = [];
  for (const candle of snapshot) {
    if (candle.start % duration === 0) {
      result.push({ ...candle });
      continue;
    }
    const bar = result.at(-1);
    if (!bar) continue;
    bar.high = Math.max(bar.high, candle.high);
    bar.low = Math.min(bar.low, candle.low);
    bar.close = candle.close;
    bar.volume += candle.volume;
  }
  return result;
}
