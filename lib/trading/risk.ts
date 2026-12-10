import type { Instrument } from "./bybit.ts";
import type { Balance, Decision, Settings, Ticker } from "./types.ts";

export type OrderPlan = {
  params: { side: "Buy" | "Sell"; orderType: Settings["orderType"]; qty: string; takeProfit: string;
    stopLoss: string; price?: string; timeInForce?: "IOC" };
  sizingEntry: number; rewardRisk: number; estimatedRisk: number; reservedMargin: number;
};

const marketEntryBuffer = 0.0015;
const feeAllowance = 0.0015;
const exitBuffer = 0.001;

export function validSettings(value: Partial<Settings>): value is Settings {
  return (value.environment === "testnet" || value.environment === "mainnet") &&
    (value.orderType === "Limit" || value.orderType === "Market") &&
    Number.isInteger(value.leverage) && value.leverage! >= 1 && value.leverage! <= 5 &&
    Number.isFinite(value.riskPercent) && value.riskPercent! >= 0.1 && value.riskPercent! <= 2 &&
    Number.isInteger(value.minConfidence) && value.minConfidence! >= 75 && value.minConfidence! <= 100;
}

function roundStep(value: number, step: string, direction: "up" | "down") {
  if (!/^\d+(\.\d+)?$/.test(step) || !(Number(step) > 0)) throw new Error("Invalid Bybit price or quantity increment.");
  const precision = step.split(".")[1]?.replace(/0+$/, "").length ?? 0;
  const increments = value / Number(step);
  const round = direction === "up" ? Math.ceil : Math.floor;
  return (round(increments) * Number(step)).toFixed(precision);
}

export function orderPlan(decision: Decision, settings: Settings, quote: Ticker, atr: number, balance: Balance,
  instrument: Instrument, reserved: number): OrderPlan | string {
  if (!validSettings(settings)) return "Risk settings are outside supported limits.";
  if (decision.action === "HOLD") return "The model chose HOLD.";
  if (decision.confidence < settings.minConfidence) return "Confidence is below the configured threshold.";
  if (decision.take_profit === null || decision.stop_loss === null) return "The proposed order has no TP/SL.";
  if (settings.leverage > instrument.maxLeverage) return "Configured leverage exceeds the instrument maximum.";
  if (!(quote.bid > 0) || quote.ask < quote.bid || Math.abs(decision.entry_price - quote.mark) > quote.mark * 0.005) {
    return "The latest quote is too far from the proposed entry.";
  }

  const long = decision.action === "LONG";
  const takeProfit = roundStep(decision.take_profit, instrument.tickSize, long ? "down" : "up");
  const stopLoss = roundStep(decision.stop_loss, instrument.tickSize, long ? "down" : "up");
  const price = roundStep(decision.entry_price, instrument.tickSize, long ? "down" : "up");
  const limit = Number(price);
  const worstEntry = settings.orderType === "Limit" ? limit : long
    ? Math.max(quote.ask, quote.mark) * (1 + marketEntryBuffer)
    : Math.min(quote.bid, quote.mark) * (1 - marketEntryBuffer);
  const tp = Number(takeProfit);
  const sl = Number(stopLoss);
  if ([tp, sl, worstEntry, limit].some((value) => value < instrument.minPrice || value > instrument.maxPrice)) {
    return "A rounded price is outside exchange limits.";
  }
  const floor = Math.min(limit, worstEntry, quote.mark);
  const ceiling = Math.max(limit, worstEntry, quote.mark);
  if (long ? sl >= floor || tp <= ceiling : tp >= floor || sl <= ceiling) {
    return "TP and SL do not bracket the proposed entry and current mark.";
  }

  const riskEntry = long ? ceiling : floor;
  const stopDistance = Math.abs(riskEntry - sl);
  if (!(atr > 0) || stopDistance > Math.min(riskEntry * 0.015, atr * 2)) {
    return "Stop distance exceeds the tighter of 1.5% and 2× ATR.";
  }
  const rewardRisk = Math.abs(tp - riskEntry) / stopDistance;
  if (rewardRisk < 1.5) return "Recalculated reward-to-risk is below 1.5.";
  const budget = Math.min(balance.wallet, balance.equity) * settings.riskPercent / 100;
  const available = (balance.available ?? 0) - reserved;
  if (!(budget > 0) || !(available > 0)) return "No usable isolated USDT margin is available.";

  const notionalEntry = Math.max(quote.ask, riskEntry, limit);
  const estimatedLossPerUnit = stopDistance + notionalEntry * feeAllowance + sl * exitBuffer;
  const marginPerUnit = notionalEntry * (1 / settings.leverage + feeAllowance);
  const maxQty = settings.orderType === "Limit" ? instrument.maxQty : instrument.maxMarketQty;
  const qty = roundStep(Math.min(budget / estimatedLossPerUnit, available / marginPerUnit, maxQty),
    instrument.qtyStep, "down");
  const quantity = Number(qty);
  if (quantity < instrument.minQty || quantity * Math.min(limit, worstEntry) < instrument.minNotional ||
      quantity * estimatedLossPerUnit > budget || quantity * marginPerUnit > available) {
    return "Risk-sized quantity is outside the exchange or account limits.";
  }
  return {
    params: { side: long ? "Buy" : "Sell", orderType: settings.orderType, qty, takeProfit, stopLoss,
      ...(settings.orderType === "Limit" ? { price, timeInForce: "IOC" as const } : {}) },
    sizingEntry: riskEntry, rewardRisk, estimatedRisk: quantity * estimatedLossPerUnit,
    reservedMargin: quantity * marginPerUnit,
  };
}
