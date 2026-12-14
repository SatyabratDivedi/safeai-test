import type { Instrument } from "./bybit.ts";
import { createTradeSetup, type SetupContext, type TradeSetup } from "./setup.ts";
import { defaults, marginPercent, maxLossPercent, maxStopPercent, minRewardRisk } from "./types.ts";
import type { Balance, Decision, Settings, Ticker } from "./types.ts";

export type OrderPlan = {
  params: { side: "Buy" | "Sell"; orderType: Settings["orderType"]; qty: string; takeProfit: string;
    stopLoss: string; price?: string; timeInForce?: "IOC" };
  sizingEntry: number; rewardRisk: number; estimatedRisk: number; reservedMargin: number;
  setup?: TradeSetup;
};

const marketEntryBuffer = 0.0015;
const feeAllowance = 0.0015;
const exitBuffer = 0.001;

export function validSettings(value: Partial<Settings>): value is Settings {
  return (value.environment === "testnet" || value.environment === "mainnet") &&
    (value.orderType === "Limit" || value.orderType === "Market") &&
    value.leverage === defaults.leverage && value.riskPercent === defaults.riskPercent &&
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
  instrument: Instrument, reserved: number, context?: SetupContext): OrderPlan | string {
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
  // A long limit cannot fill above its limit. Allow headroom for higher short fills.
  const notionalEntry = long && settings.orderType === "Limit" ? limit :
    Math.max(limit, quote.ask * (1 + marketEntryBuffer), quote.mark * (1 + marketEntryBuffer));
  const marginPerUnit = notionalEntry / settings.leverage;
  const estimatedLossPerUnit = stopDistance + notionalEntry * feeAllowance + sl * exitBuffer;
  // Check per unit so rounding or a partial fill cannot increase the planned loss percentage.
  if (estimatedLossPerUnit > worstEntry / settings.leverage * maxLossPercent / 100) {
    return "Estimated stop loss exceeds 25% of trade margin.";
  }
  if (!(atr > 0)) return "ATR is unavailable.";
  if (atr * 1.5 > riskEntry * maxStopPercent) {
    return "Volatility is too high: 1.5× ATR exceeds the 2.2% stop limit.";
  }
  if (stopDistance > Math.min(riskEntry * maxStopPercent, atr * 2)) {
    return "Stop distance exceeds the tighter of 2.2% and 2× ATR.";
  }
  const rewardRisk = Math.abs(tp - riskEntry) / stopDistance;
  if (rewardRisk < minRewardRisk) return "Recalculated reward-to-risk is below 2.0.";
  const accountBase = Math.min(balance.wallet, balance.equity);
  const marginCap = accountBase * marginPercent / 100;
  const riskCap = accountBase * settings.riskPercent / 100;
  const available = (balance.available ?? 0) - reserved;
  if (!(marginCap > 0) || !(riskCap > 0) || !(available > 0)) return "No usable isolated USDT margin is available.";

  const reservePerUnit = marginPerUnit + notionalEntry * feeAllowance;
  const maxQty = settings.orderType === "Limit" ? instrument.maxQty : instrument.maxMarketQty;
  const qty = roundStep(Math.min(
    riskCap / estimatedLossPerUnit,
    marginCap / marginPerUnit,
    available / reservePerUnit,
    maxQty,
  ), instrument.qtyStep, "down");
  const quantity = Number(qty);
  if (quantity < instrument.minQty || quantity * Math.min(limit, worstEntry) < instrument.minNotional ||
      quantity * estimatedLossPerUnit > riskCap ||
      quantity * marginPerUnit > marginCap || quantity * reservePerUnit > available) {
    return "Risk-sized quantity is outside the exchange or account limits.";
  }
  const setup = createTradeSetup(decision, { orderType: settings.orderType, ...context }) ?? undefined;
  return {
    params: { side: long ? "Buy" : "Sell", orderType: settings.orderType, qty, takeProfit, stopLoss,
      ...(settings.orderType === "Limit" ? { price, timeInForce: "IOC" as const } : {}) },
    sizingEntry: riskEntry, rewardRisk, estimatedRisk: quantity * estimatedLossPerUnit,
    reservedMargin: quantity * reservePerUnit,
    setup,
  };
}
