import { higherTimeframeTrend, indicators } from "./indicators.ts";
import { maxStopPercent, minAdxTrend } from "./types.ts";
import type { Candle, Symbol } from "./types.ts";

export { minAdxTrend };

export function marketOverview(candles: Candle[], htfCandles?: Candle[]) {
  const { close, volume } = candles.at(-1)!;
  const { ema9, ema21, ema50, ema200, rsi14, macd, atr14, adx14, adxRising, donchian20, volumeSma20 } = indicators(candles);
  const volumeRatio = volumeSma20 > 0 ? volume / volumeSma20 : null;
  const histogram = macd.histogram;
  const htf = htfCandles && htfCandles.length >= 50 ? higherTimeframeTrend(htfCandles) : null;
  const bullish = close > Math.max(ema9, ema21, ema200);
  const bearish = close < Math.min(ema9, ema21, ema200);
  const trend = bullish ? "Bullish" : bearish ? "Bearish" : "Mixed";

  // A public momentum & breakout screen only. The trading worker evaluates its own 1H + 4H signals.
  let assessment = "HOLD";
  const volatilityOk = atr14 > 0 && atr14 * 1.5 <= close * maxStopPercent;
  if (volume > volumeSma20 && adx14 >= minAdxTrend && adxRising && volatilityOk) {
    const htfBull = !htf || htf.trend === "Bullish";
    const htfBear = !htf || htf.trend === "Bearish";
    if (htfBull && close > donchian20.high && ema9 > ema21 && histogram > 0 && rsi14 > 50 && rsi14 < 75) {
      assessment = "Watch for LONG";
    }
    if (htfBear && close < donchian20.low && ema9 < ema21 && histogram < 0 && rsi14 > 25 && rsi14 < 50) {
      assessment = "Watch for SHORT";
    }
  }
  return {
    close, ema9, ema21, ema50, ema200, rsi14, histogram, atr14, adx14, adxRising,
    donchianHigh: donchian20.high, donchianLow: donchian20.low, htfTrend: htf?.trend ?? null,
    volume, volumeSma20, volumeRatio, trend, assessment,
  };
}

export type MarketOverview = ReturnType<typeof marketOverview>;
export type OverviewSnapshot = { closeAt: number; markets: Partial<Record<Symbol, MarketOverview & { candles: Candle[]; warmup: Candle[] }>> };
