import { minRewardRisk } from "./types.ts";
import type { Candle, Decision, OrderType, Symbol } from "./types.ts";

export type TakeProfitTarget = {
  level: "TP1" | "TP2" | "TP3" | "TP4" | string;
  price: number;
  description: string;
  isLiquidityPool?: boolean;
};

export type TradeSetup = {
  title: string;
  symbol: Symbol;
  coinName: string;
  action: "LONG" | "SHORT";
  score: number;
  scoreRating: string;
  scoreText: string;
  entry: number;
  entryType: "limit order" | "market order";
  entryZone: string;
  entryText: string;
  stopLoss: number;
  stopLossReason: string;
  stopLossText: string;
  targets: TakeProfitTarget[];
  rewardRisk: number;
  rawText: string;
};

const coinNames: Record<Symbol, string> = {
  BTCUSDT: "Bitcoin",
  ETHUSDT: "Ethereum",
  SOLUSDT: "Solana",
};

export function formatPrice(value: number): string {
  const decimals = value >= 1_000 ? 0 : value >= 10 ? 2 : 4;
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatCompactZone(value: number): string {
  if (value >= 1_000) {
    const k = value / 1_000;
    const formatted = k.toFixed(k >= 10 ? 1 : 2).replace(/\.0+$/, "");
    return `${formatted}K`;
  }
  return value.toFixed(2);
}

function roundToStep(value: number, step = 0.01): number {
  const precision = step.toString().split(".")[1]?.length ?? 2;
  const multiplier = Math.pow(10, precision);
  return Math.round(value * multiplier) / multiplier;
}

export type SetupContext = {
  orderType?: OrderType;
  candles?: Candle[];
  liquidation_reference?: {
    peaks?: {
      long?: { price: number; intensity: number } | null;
      short?: { price: number; intensity: number } | null;
    };
  };
};

export function createTradeSetup(
  decision: Decision | null | undefined,
  context?: SetupContext,
): TradeSetup | null {
  if (!decision || decision.action === "HOLD") return null;
  if (decision.take_profit == null || decision.stop_loss == null) return null;

  const { symbol, action, entry_price: entry, take_profit: tp1Price, stop_loss: slPrice, confidence } = decision;
  const isShort = action === "SHORT";
  const coinName = coinNames[symbol] ?? symbol.replace("USDT", "");
  const orderType: "limit order" | "market order" =
    context?.orderType === "Market" ? "market order" : "limit order";

  const score = Math.round((confidence / 10) * 10) / 10;
  const scoreRating =
    score >= 8.0
      ? "good to trade."
      : score >= 7.5
      ? "acceptable to trade."
      : "caution, wait for confirmation.";
  const scoreText = `Trade score: ${score.toFixed(1)} / 10, ${scoreRating}`;

  const title = `${isShort ? "🔻" : "🟢"} ${coinName} ${isShort ? "Short" : "Long"} Trade Setup`;

  const zoneBuffer = entry * 0.003;
  const zoneLow = Math.min(entry - zoneBuffer, entry);
  const zoneHigh = Math.max(entry + zoneBuffer, entry);
  const entryZone = isShort
    ? `inside the ${formatCompactZone(zoneLow)}–${formatCompactZone(zoneHigh)} flip zone.`
    : `inside the ${formatCompactZone(zoneLow)}–${formatCompactZone(zoneHigh)} demand zone.`;
  const entryText = `Entry: ${formatPrice(entry)} (${orderType}), ${entryZone}`;

  const candles = context?.candles;
  let stopLossReason = "";
  if (candles && candles.length >= 10) {
    if (isShort) {
      const todayHigh = Math.max(...candles.map((c) => c.high));
      const recentHighs = candles.slice(-15).map((c) => c.high);
      const lastLowerHigh = Math.max(...recentHighs.slice(0, -2));
      if (slPrice >= todayHigh) {
        stopLossReason = `That is above today's high (${formatPrice(todayHigh)}) and the last lower high (${formatPrice(lastLowerHigh)}), so it sits a bit further from entry as you prefer.`;
      } else {
        stopLossReason = `That sits above the recent 1-hour swing high (${formatPrice(lastLowerHigh)}) with a 1.5× ATR buffer for invalidation protection.`;
      }
    } else {
      const todayLow = Math.min(...candles.map((c) => c.low));
      const recentLows = candles.slice(-15).map((c) => c.low);
      const lastHigherLow = Math.min(...recentLows.slice(0, -2));
      if (slPrice <= todayLow) {
        stopLossReason = `That is below today's low (${formatPrice(todayLow)}) and the last higher low (${formatPrice(lastHigherLow)}), so it sits a bit further from entry as you prefer.`;
      } else {
        stopLossReason = `That sits below the recent 1-hour swing low (${formatPrice(lastHigherLow)}) with a 1.5× ATR buffer for invalidation protection.`;
      }
    }
  } else {
    stopLossReason = isShort
      ? "That is placed above recent 1-hour swing resistance with a 1.5× ATR buffer for invalidation protection."
      : "That is placed below recent 1-hour swing support with a 1.5× ATR buffer for invalidation protection.";
  }
  const stopLossText = `Stop loss: ${formatPrice(slPrice)}. ${stopLossReason}`;

  const primaryDelta = Math.abs(tp1Price - entry);
  const step = symbol === "SOLUSDT" ? 0.01 : symbol === "ETHUSDT" ? 0.05 : 1;

  const tp1: TakeProfitTarget = {
    level: "TP1",
    price: tp1Price,
    description: isShort ? "Today's support. Move your SL to entry here." : "Today's resistance. Move your SL to entry here.",
  };

  const tp2Price = roundToStep(isShort ? entry - primaryDelta * 1.85 : entry + primaryDelta * 1.85, step);
  const tp2: TakeProfitTarget = {
    level: "TP2",
    price: tp2Price,
    description: isShort ? "Key intraday support level." : "Key intraday resistance level.",
  };

  const tp3Price = roundToStep(isShort ? entry - primaryDelta * 2.75 : entry + primaryDelta * 2.75, step);
  const tp3: TakeProfitTarget = {
    level: "TP3",
    price: tp3Price,
    description: isShort ? "The top of the range demand zone." : "The bottom of the range supply zone.",
  };

  const peaks = context?.liquidation_reference?.peaks;
  let tp4Price = 0;
  let tp4Description = "";

  if (isShort) {
    const longLiquidation = peaks?.long?.price;
    if (longLiquidation && longLiquidation < entry && longLiquidation <= tp3Price) {
      tp4Price = roundToStep(longLiquidation, step);
      const rangeLow = roundToStep(longLiquidation * 0.998, step);
      tp4Description = `The liquidity pool sitting just above the range low (${formatPrice(rangeLow)}).`;
    } else {
      tp4Price = roundToStep(entry - primaryDelta * 3.65, step);
      const rangeLow = roundToStep(tp4Price * 0.999, step);
      tp4Description = `The liquidity pool sitting just above the range low (${formatPrice(rangeLow)}).`;
    }
  } else {
    const shortLiquidation = peaks?.short?.price;
    if (shortLiquidation && shortLiquidation > entry && shortLiquidation >= tp3Price) {
      tp4Price = roundToStep(shortLiquidation, step);
      const rangeHigh = roundToStep(shortLiquidation * 1.002, step);
      tp4Description = `The liquidity pool sitting just below the range high (${formatPrice(rangeHigh)}).`;
    } else {
      tp4Price = roundToStep(entry + primaryDelta * 3.65, step);
      const rangeHigh = roundToStep(tp4Price * 1.001, step);
      tp4Description = `The liquidity pool sitting just below the range high (${formatPrice(rangeHigh)}).`;
    }
  }

  const tp4: TakeProfitTarget = {
    level: "TP4",
    price: tp4Price,
    description: tp4Description,
    isLiquidityPool: true,
  };

  const targets = [tp1, tp2, tp3, tp4];

  const stopDistance = Math.abs(entry - slPrice);
  const rewardRisk = stopDistance > 0 ? Math.round((primaryDelta / stopDistance) * 100) / 100 : minRewardRisk;

  const lines = [
    title,
    "",
    `⭐ ${scoreText}`,
    "",
    `🎯 ${entryText}`,
    `❌ ${stopLossText}`,
    "",
    `✅ ${tp1.level}: ${formatPrice(tp1.price)}. ${tp1.description}`,
    `✅ ${tp2.level}: ${formatPrice(tp2.price)}.`,
    `✅ ${tp3.level}: ${formatPrice(tp3.price)}. ${tp3.description}`,
    `🏁 ${tp4.level}: ${formatPrice(tp4.price)}. ${tp4.description}`,
  ];

  return {
    title,
    symbol,
    coinName,
    action,
    score,
    scoreRating,
    scoreText,
    entry,
    entryType: orderType,
    entryZone,
    entryText,
    stopLoss: slPrice,
    stopLossReason,
    stopLossText,
    targets,
    rewardRisk,
    rawText: lines.join("\n"),
  };
}
