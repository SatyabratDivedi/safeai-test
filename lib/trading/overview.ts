import { indicators } from "./indicators.ts";
import type { Candle, Symbol } from "./types.ts";

export function marketOverview(candles: Candle[]) {
  const { close, volume } = candles.at(-1)!;
  const { ema9, ema21, ema200, rsi14, macd, atr14, volumeSma20 } = indicators(candles);
  const volumeRatio = volumeSma20 > 0 ? volume / volumeSma20 : null;
  const histogram = macd.histogram;
  const bullish = close > Math.max(ema9, ema21, ema200);
  const bearish = close < Math.min(ema9, ema21, ema200);
  const trend = bullish ? "Bullish" : bearish ? "Bearish" : "Mixed";

  // A public momentum screen only. The trading worker evaluates its own signals.
  let assessment = "HOLD";
  if (volume > volumeSma20) {
    if (bullish && histogram > 0 && rsi14 > 50 && rsi14 < 72) assessment = "Watch for LONG";
    if (bearish && histogram < 0 && rsi14 > 28 && rsi14 < 50) assessment = "Watch for SHORT";
  }
  return { close, ema9, ema21, ema200, rsi14, histogram, atr14, volume, volumeSma20, volumeRatio, trend, assessment };
}

export type MarketOverview = ReturnType<typeof marketOverview>;
export type OverviewSnapshot = { closeAt: number; markets: Partial<Record<Symbol, MarketOverview & { candles: Candle[]; warmup: Candle[] }>> };
