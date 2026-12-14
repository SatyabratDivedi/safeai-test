import { ema } from "./indicators.ts";
import { intervalMs, strategyIntervalMs, type Candle, type Position, type Signal, type Symbol } from "./types.ts";

// Both snapshots are ascending. Prefer the newer copy on overlap and
// never draw a continuous chart across a gap in the feed.
export function mergeCandles(older: Candle[], newer: Candle[], duration = intervalMs) {
  if (!newer.length || !older.length || older.at(-1)!.start + duration < newer[0].start) return newer;
  const overlap = older.findIndex(c => c.start >= newer[0].start);
  return (overlap < 0 ? older : older.slice(0, overlap)).concat(newer);
}

export function averages(candles: Candle[], count: number, liveCount = candles.length) {
  const closes = candles.map(c => c.close);
  // Loading earlier pages must not change the worker's live EMA readings.
  function values(period: number) {
    if (closes.length < period) return [];
    const series = ema(closes, period);
    if (liveCount >= period && liveCount < closes.length) {
      const live = ema(closes.slice(-liveCount), period);
      series.splice(series.length - live.length, live.length, ...live);
    }
    return series.slice(-count);
  }
  return ([9, 21, 200] as const).map((period, i) => ({
    period,
    color: ["var(--market-warning)", "var(--color-accent)", "var(--wave-peak)"][i],
    values: values(period),
  }));
}

// Confirm pivots only after the candles to their right have closed.
export function structure(data: Candle[], visibleCount = data.length) {
  const width = Math.max(2, Math.round(visibleCount / 24));
  const pivots: { index: number; price: number; high: boolean }[] = [];
  for (let i = width; i < data.length - width; i++) {
    const window = data.slice(i - width, i + width + 1);
    const high = data[i].high === Math.max(...window.map(c => c.high));
    const low = data[i].low === Math.min(...window.map(c => c.low));
    if (high === low) continue;
    const price = high ? data[i].high : data[i].low;
    const previous = pivots.at(-1);
    if (previous?.high === high) {
      if (high ? price <= previous.price : price >= previous.price) continue;
      pivots.pop();
    }
    pivots.push({ index: i, high, price });
  }
  return pivots;
}

export function currentDecision(symbol: Symbol, candle: Candle, signal?: Signal) {
  if (signal?.symbol !== symbol) return null;
  const signalClose = Date.parse(signal.candleClose);
  const barClose = candle.start + intervalMs;
  if (barClose < signalClose || barClose >= signalClose + strategyIntervalMs) return null;
  return signal.decision?.symbol === symbol ? signal.decision : null;
}

export function tradeLevels(symbol: Symbol, candle: Candle, positions?: Position[] | null, signal?: Signal) {
  const position = positions?.[0];
  if (position) return { ...position, label: `Open · ${position.side}` };
  const d = currentDecision(symbol, candle, signal);
  if (!d || d.action === "HOLD" || !d.take_profit || !d.stop_loss) return null;
  const { entry_price: entry, take_profit: takeProfit, stop_loss: stopLoss } = d;
  if (d.action === "LONG" ? !(stopLoss < entry && entry < takeProfit) : !(takeProfit < entry && entry < stopLoss)) return null;
  return { entry, takeProfit, stopLoss, label: `Signal · ${d.action} · ${signal?.status}` };
}

// Leave room for price tags while keeping the lines at their exact prices.
export function spreadLabels<T extends { y: number }>(levels: T[]) {
  const sorted = [...levels].sort((a, b) => a.y - b.y);
  let last = -16;
  return sorted.map((level, i) => {
    last = Math.min(180 - 16 * (sorted.length - i - 1), Math.max(last + 16, level.y));
    return { ...level, tag: last };
  });
}
