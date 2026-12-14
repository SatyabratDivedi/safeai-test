import { htfTrendPersistence } from "./types.ts";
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

function adxSeries(candles: Candle[], period = 14) {
  if (candles.length < period * 2 + 1) return { current: 0, previous: 0 };
  const tr: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const { high, low } = candles[i];
    const prev = candles[i - 1];
    const up = high - prev.high;
    const down = prev.low - low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    tr.push(Math.max(high - low, Math.abs(high - prev.close), Math.abs(low - prev.close)));
  }
  let smoothTr = tr.slice(0, period).reduce((sum, value) => sum + value, 0);
  let smoothPlus = plusDm.slice(0, period).reduce((sum, value) => sum + value, 0);
  let smoothMinus = minusDm.slice(0, period).reduce((sum, value) => sum + value, 0);
  const dx: number[] = [];
  for (let i = period - 1; i < tr.length; i++) {
    if (i >= period) {
      smoothTr = smoothTr - smoothTr / period + tr[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
    }
    const plusDi = smoothTr > 0 ? (100 * smoothPlus) / smoothTr : 0;
    const minusDi = smoothTr > 0 ? (100 * smoothMinus) / smoothTr : 0;
    dx.push(plusDi + minusDi > 0 ? (100 * Math.abs(plusDi - minusDi)) / (plusDi + minusDi) : 0);
  }
  if (dx.length < period) return { current: 0, previous: 0 };
  let current = mean(dx.slice(0, period));
  let previous = current;
  for (let i = period; i < dx.length; i++) {
    previous = current;
    current = (current * (period - 1) + dx[i]) / period;
  }
  return { current, previous };
}

export function higherTimeframeTrend(candles: Candle[], persistence = htfTrendPersistence) {
  const closes = candles.map(({ close }) => close);
  const close = closes.at(-1)!;
  const ema21 = ema(closes, Math.min(21, closes.length)).at(-1)!;
  const ema50Series = ema(closes, Math.min(50, closes.length));
  const ema50 = ema50Series.at(-1)!;
  const window = Math.min(persistence, ema50Series.length);
  let consecutiveAbove = 0;
  for (let offset = 1; offset <= window; offset++) {
    if (closes[closes.length - offset] > ema50Series[ema50Series.length - offset]) consecutiveAbove++;
    else break;
  }
  let consecutiveBelow = 0;
  for (let offset = 1; offset <= window; offset++) {
    if (closes[closes.length - offset] < ema50Series[ema50Series.length - offset]) consecutiveBelow++;
    else break;
  }
  const trend = consecutiveAbove >= persistence && ema21 > ema50
    ? "Bullish"
    : consecutiveBelow >= persistence && ema21 < ema50
      ? "Bearish"
      : "Neutral";
  return { close, ema21, ema50, consecutiveAbove, consecutiveBelow, trend } as const;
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
  const prior20 = candles.slice(-21, -1);
  const adx = adxSeries(candles, 14);
  return {
    ema9: ema(closes, 9).at(-1)!, ema21: ema(closes, 21).at(-1)!, ema50: ema(closes, 50).at(-1)!,
    ema200: ema(closes, 200).at(-1)!,
    rsi14: loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss),
    macd: { line, signal, histogram: line - signal },
    atr14: wilder(trueRanges, 14),
    adx14: adx.current,
    previousAdx14: adx.previous,
    adxRising: adx.current > adx.previous,
    donchian20: {
      high: Math.max(...prior20.map(({ high }) => high)),
      low: Math.min(...prior20.map(({ low }) => low)),
    },
    volumeSma20: mean(candles.slice(-20).map(({ volume }) => volume)),
  };
}
