import type { Candle } from "./types.ts";

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function ema(values: number[], period: number) {
  let value = mean(values.slice(0, period));
  const weight = 2 / (period + 1);
  return [value, ...values.slice(period).map((price) => (value += (price - value) * weight))];
}

function wilder(values: number[], period: number) {
  return values.slice(period).reduce((previous, value) => (previous * (period - 1) + value) / period,
    mean(values.slice(0, period)));
}

export function indicators(candles: Candle[]) {
  const closes = candles.map(({ close }) => close);
  const changes = closes.slice(1).map((close, i) => close - closes[i]);
  const gain = wilder(changes.map((change) => Math.max(change, 0)), 14);
  const loss = wilder(changes.map((change) => Math.max(-change, 0)), 14);
  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const macd = slow.map((value, i) => fast[i + 14] - value);
  const line = macd.at(-1)!;
  const signal = ema(macd, 9).at(-1)!;
  const trueRanges = candles.slice(1).map(({ high, low }, i) =>
    Math.max(high - low, Math.abs(high - closes[i]), Math.abs(low - closes[i])));
  return {
    ema9: ema(closes, 9).at(-1)!, ema21: ema(closes, 21).at(-1)!, ema200: ema(closes, 200).at(-1)!,
    rsi14: loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss),
    macd: { line, signal, histogram: line - signal },
    atr14: wilder(trueRanges, 14),
    volumeSma20: mean(candles.slice(-20).map(({ volume }) => volume)),
  };
}
