import { higherTimeframeTrend, indicators } from "./indicators.ts";
import { chartCandles } from "./chart-intervals.ts";
import {
  defaults, isWeekdayUtc, marginPercent, maxStopPercent, minAdxTrend, minRewardRisk, riskPercent,
  strategyIntervalMs as hour, symbols,
} from "./types.ts";
import type { Candle, Symbol } from "./types.ts";

export const initialCapital = 1000;
export const warmup = 400; // 100 completed four-hour candles
export type TradeSide = "Long" | "Short";
export type TradeOutcome = "tp" | "sl" | "close";
export type BacktestTrade = {
  quantity: number;
  symbol: Symbol;
  side: TradeSide;
  leverage: number;
  entry: number;
  exit: number;
  takeProfit: number;
  stopLoss: number;
  openedAt: number;
  closedAt: number;
  pnl: number;
  outcome: TradeOutcome;
};
export type Day = { date: string; pnl: number; balance: number; exits: number; trades: BacktestTrade[] };
export type MonthSummary = {
  key: string;
  start: number;
  entries: Day[];
  startBalance: number;
  endBalance: number;
  pnl: number;
  returnPct: number;
  trades: number;
  longs: number;
  shorts: number;
  wins: number;
  losses: number;
};
export type AssetSummary = {
  symbol: Symbol;
  trades: number;
  longs: number;
  shorts: number;
  wins: number;
  winRatePct: number;
  pnl: number;
};
export type DirectionSummary = {
  side: TradeSide;
  trades: number;
  wins: number;
  winRatePct: number;
  pnl: number;
};
export type BacktestSummary = {
  startingBalance: number;
  endingBalance: number;
  netPnl: number;
  returnPct: number;
  balances: number[];
  drawdowns: number[];
  peakBalance: number;
  peakIndex: number;
  maxDrawdownPct: number;
  maxDrawdownCents: number;
  maxDrawdownIndex: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number | null;
  greenMonths: number;
  estimatedFeesCents: number;
  months: MonthSummary[];
  byAsset: AssetSummary[];
  byDirection: DirectionSummary[];
};
type Position = {
  entry: number;
  quantity: number;
  stop: number;
  target: number;
  openedAt: number;
  leverage: number;
};

export function period(now: Date) {
  const month = now.getUTCMonth();
  const year = now.getUTCFullYear();
  return { start: Date.UTC(year - 1, month), end: Date.UTC(year, month) };
}

function enter(bars: Candle[], fourHour: Candle[], i: number, balance: number): Position | undefined {
  const entryBar = bars[i];
  if (!isWeekdayUtc(entryBar.start)) return;
  const last = bars[i - 1];
  // Reject non-breakouts before computing the full indicator window.
  const prior = bars.slice(i - 21, i - 1);
  const long = prior.every(bar => last.close > bar.high);
  if (!long && !prior.every(bar => last.close < bar.low)) return;
  const end = Math.floor(i / 4);
  const { trend } = higherTimeframeTrend(fourHour.slice(end - 100, end));
  if (trend !== (long ? "Bullish" : "Bearish")) return;
  const m = indicators(bars.slice(i - 300, i));
  if (m.adx14 < minAdxTrend || !m.adxRising || last.volume <= m.volumeSma20) return;
  if (long ? !(m.ema9 > m.ema21 && m.macd.histogram > 0 && m.rsi14 > 50 && m.rsi14 < 75)
           : !(m.ema9 < m.ema21 && m.macd.histogram < 0 && m.rsi14 > 25 && m.rsi14 < 50)) return;
  const entry = entryBar.open;
  const distance = 1.5 * m.atr14;
  // Reject excess-volatility regimes instead of clamping the stop below 1.5× ATR.
  if (!(distance > 0) || distance > maxStopPercent * entry) return;
  const side = long ? 1 : -1;
  const riskUsd = balance * riskPercent / 100;
  const maxNotional = balance * marginPercent / 100 * defaults.leverage;
  const quantity = side * Math.min(riskUsd / distance, maxNotional / entry);
  return {
    entry,
    quantity,
    stop: entry - side * distance,
    target: entry + side * distance * minRewardRisk,
    openedAt: entryBar.start,
    leverage: defaults.leverage,
  };
}

export function exitResolution(p: Pick<Position, "quantity" | "stop" | "target">, bar: Candle):
  { price: number; outcome: "tp" | "sl" } | undefined {
  // Assume the stop fires first if the intrabar sequence is unknown.
  if (p.quantity > 0) {
    if (bar.low <= p.stop) return { price: Math.min(p.stop, bar.open), outcome: "sl" };
    if (bar.high >= p.target) return { price: p.target, outcome: "tp" };
  } else {
    if (bar.high >= p.stop) return { price: Math.max(p.stop, bar.open), outcome: "sl" };
    if (bar.low <= p.target) return { price: p.target, outcome: "tp" };
  }
}

export function exitPrice(p: Pick<Position, "quantity" | "stop" | "target">, bar: Candle) {
  return exitResolution(p, bar)?.price;
}

export function replay(history: Record<Symbol, Candle[]>) {
  const markets = symbols.map(symbol => {
    const bars = history[symbol];
    return { symbol, bars, fourHour: chartCandles(bars, 4 * hour), position: undefined as Position | undefined };
  });
  const days: Day[] = [];
  let cash = initialCapital;
  let balance = initialCapital * 100;
  let dayTrades: BacktestTrade[] = [];
  const length = markets[0].bars.length;
  for (let i = warmup; i < length; i++) {
    const openingCash = cash;
    for (const market of markets) {
      const bar = market.bars[i];
      if (!market.position && openingCash > 0) market.position = enter(market.bars, market.fourHour, i, openingCash);
      const p = market.position;
      if (!p) continue;
      const resolved = exitResolution(p, bar);
      const exit = resolved?.price ?? (i === length - 1 ? bar.close : undefined);
      if (exit === undefined) continue;
      const realized = (exit - p.entry) * p.quantity;
      cash += realized;
      dayTrades.push({
        symbol: market.symbol,
        quantity: Math.abs(p.quantity),
        side: p.quantity > 0 ? "Long" : "Short",
        leverage: p.leverage,
        entry: p.entry,
        exit,
        takeProfit: p.target,
        stopLoss: p.stop,
        openedAt: p.openedAt,
        closedAt: bar.start + hour,
        pnl: Math.round(realized * 100),
        outcome: resolved?.outcome ?? "close",
      });
      market.position = undefined;
    }
    if ((i + 1 - warmup) % 24 === 0) {
      dayTrades.sort((a, b) => a.closedAt - b.closedAt || a.openedAt - b.openedAt);
      const pnl = dayTrades.reduce((sum, trade) => sum + trade.pnl, 0);
      balance += pnl;
      const date = new Date(markets[0].bars[i].start).toISOString().slice(0, 10);
      days.push({ date, balance, pnl, exits: dayTrades.length, trades: dayTrades });
      dayTrades = [];
    }
  }
  return days;
}

const takerFeeRate = 0.00055;

export function summarizeBacktest(days: Day[]): BacktestSummary {
  const startingBalance = initialCapital * 100;
  const endingBalance = days.at(-1)?.balance ?? startingBalance;
  const netPnl = endingBalance - startingBalance;
  const returnPct = startingBalance > 0 ? (netPnl / startingBalance) * 100 : 0;

  const balances = [startingBalance, ...days.map(day => day.balance)];
  const drawdowns: number[] = [];
  let runningPeak = startingBalance;
  let peakBalance = startingBalance;
  let peakIndex = 0;
  let maxDrawdownPct = 0;
  let maxDrawdownCents = 0;
  let maxDrawdownIndex = -1;

  for (let i = 0; i < balances.length; i++) {
    const value = balances[i];
    if (value > runningPeak) runningPeak = value;
    if (value > peakBalance) {
      peakBalance = value;
      peakIndex = i;
    }
    const ddCents = runningPeak - value;
    const ddPct = runningPeak > 0 ? (ddCents / runningPeak) * 100 : 0;
    drawdowns.push(-ddPct);
    if (ddPct > maxDrawdownPct) {
      maxDrawdownPct = ddPct;
      maxDrawdownCents = ddCents;
      maxDrawdownIndex = i - 1;
    }
  }

  const trades = days.flatMap(day => day.trades ?? []);
  const wins = trades.filter(trade => trade.pnl > 0).length;
  const losses = trades.filter(trade => trade.pnl < 0).length;
  const winRatePct = trades.length ? (wins / trades.length) * 100 : 0;
  const grossProfit = trades.filter(trade => trade.pnl > 0).reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(trades.filter(trade => trade.pnl < 0).reduce((sum, trade) => sum + trade.pnl, 0));
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : null;
  const estimatedFeesCents = Math.round(
    trades.reduce((sum, trade) => sum + (trade.entry * trade.quantity + trade.exit * trade.quantity) * takerFeeRate, 0) * 100,
  );

  const monthMap = new Map<string, { start: number; entries: Day[] }>();
  for (let i = 0; i < days.length; i++) {
    const key = days[i].date.slice(0, 7);
    const existing = monthMap.get(key);
    if (existing) existing.entries.push(days[i]);
    else monthMap.set(key, { start: i, entries: [days[i]] });
  }

  let prevBalance = startingBalance;
  const months: MonthSummary[] = [];
  for (const [key, { start, entries }] of monthMap) {
    const startBalance = prevBalance;
    const endBalance = entries.at(-1)!.balance;
    const pnl = entries.reduce((sum, day) => sum + day.pnl, 0);
    const monthTrades = entries.flatMap(day => day.trades ?? []);
    const longs = monthTrades.filter(trade => trade.side === "Long").length;
    const shorts = monthTrades.filter(trade => trade.side === "Short").length;
    const monthWins = monthTrades.filter(trade => trade.pnl > 0).length;
    const monthLosses = monthTrades.filter(trade => trade.pnl < 0).length;
    months.push({
      key,
      start,
      entries,
      startBalance,
      endBalance,
      pnl,
      returnPct: startBalance > 0 ? (pnl / startBalance) * 100 : 0,
      trades: monthTrades.length,
      longs,
      shorts,
      wins: monthWins,
      losses: monthLosses,
    });
    prevBalance = endBalance;
  }

  const byAsset: AssetSummary[] = symbols.map(symbol => {
    const list = trades.filter(trade => trade.symbol === symbol);
    const assetWins = list.filter(trade => trade.pnl > 0).length;
    return {
      symbol,
      trades: list.length,
      longs: list.filter(trade => trade.side === "Long").length,
      shorts: list.filter(trade => trade.side === "Short").length,
      wins: assetWins,
      winRatePct: list.length ? (assetWins / list.length) * 100 : 0,
      pnl: list.reduce((sum, trade) => sum + trade.pnl, 0),
    };
  }).sort((a, b) => b.pnl - a.pnl);

  const byDirection: DirectionSummary[] = (["Short", "Long"] as const).map(side => {
    const list = trades.filter(trade => trade.side === side);
    const sideWins = list.filter(trade => trade.pnl > 0).length;
    return {
      side,
      trades: list.length,
      wins: sideWins,
      winRatePct: list.length ? (sideWins / list.length) * 100 : 0,
      pnl: list.reduce((sum, trade) => sum + trade.pnl, 0),
    };
  }).sort((a, b) => b.pnl - a.pnl);

  return {
    startingBalance,
    endingBalance,
    netPnl,
    returnPct,
    balances,
    drawdowns,
    peakBalance,
    peakIndex,
    maxDrawdownPct,
    maxDrawdownCents,
    maxDrawdownIndex,
    totalTrades: trades.length,
    wins,
    losses,
    winRatePct,
    profitFactor,
    greenMonths: months.filter(month => month.pnl > 0).length,
    estimatedFeesCents,
    months,
    byAsset,
    byDirection,
  };
}
