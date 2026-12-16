import test from "node:test";
import assert from "node:assert/strict";
import { exitPrice, exitResolution, period, replay, summarizeBacktest, warmup, type Day } from "../lib/trading/backtest.ts";
import { strategyIntervalMs as hour, type Candle } from "../lib/trading/types.ts";

function flatBars(startDayMs: number, days: number, price = 100): Candle[] {
  return Array.from({ length: warmup + days * 24 }, (_, i) => ({
    start: startDayMs + (i - warmup) * hour,
    open: price, high: price, low: price, close: price, volume: 1,
  }));
}

function shortBreakoutBars(startDayMs: number, exitHourOffset: number, hit: "tp" | "sl" | "none"): Candle[] {
  const total = warmup + 48;
  const breakIndex = warmup + 21;
  const bars: Candle[] = [];
  // Steady flat history followed by a moderate downtrend so 4H trend is Bearish,
  // ADX >= 22, EMA9 < EMA21, MACD histogram < 0, and RSI stays inside (25, 50).
  // Constant volume prevents earlier entries until the breakout bar at breakIndex.
  let price = 150;
  for (let i = 0; i <= breakIndex; i++) {
    if (i >= breakIndex - 79) {
      price += -(i % 3 === 0 ? -0.35 : 0.3);
    }
    const close = Number((i === breakIndex ? price - 1.5 : price).toFixed(4));
    bars.push({
      start: startDayMs + (i - warmup) * hour,
      open: close,
      high: Number((close + 0.5).toFixed(4)),
      low: Number((close - 0.5).toFixed(4)),
      close,
      volume: i === breakIndex ? 12 : 10,
    });
  }
  // Entry occurs on hour 22 of Day 1 (index warmup + 22) at entry price.
  const entry = bars[breakIndex].close;
  for (let i = breakIndex + 1; i < total; i++) {
    const start = startDayMs + (i - warmup) * hour;
    const hourAfterEntry = i - (breakIndex + 1);
    if (hit !== "none" && hourAfterEntry === exitHourOffset) {
      if (hit === "tp") {
        // Drop sharply to trigger take profit while keeping high below stop.
        const targetHit = Number((entry * 0.92).toFixed(4));
        bars.push({ start, open: entry, high: entry, low: targetHit, close: targetHit, volume: 10 });
      } else {
        // Spike up to trigger stop loss while keeping low above target.
        const stopHit = Number((entry * 1.05).toFixed(4));
        bars.push({ start, open: entry, high: stopHit, low: entry, close: stopHit, volume: 10 });
      }
    } else {
      // Quiet bar inside (target, stop) keeping the trade open.
      const mark = Number((entry - 0.2).toFixed(4));
      bars.push({ start, open: entry, high: entry + 0.05, low: mark, close: mark, volume: 10 });
    }
  }
  return bars;
}

test("backtest uses complete UTC months across a leap day", () => {
  const { start, end } = period(new Date("2024-03-17T13:00Z"));
  assert.equal(start, Date.UTC(2023, 2));
  assert.equal(end, Date.UTC(2024, 2));
  assert.equal((end - start) / hour, 366 * 24);
});

test("stops take priority on ambiguous bars and account for gaps", () => {
  const bar = { start: 0, open: 100, close: 100, high: 110, low: 90, volume: 1 };
  const long = { entry: 100, quantity: 10, stop: 98, target: 104 };
  const short = { entry: 100, quantity: -10, stop: 102, target: 96 };
  assert.equal(exitPrice(long, bar), 98);
  assert.deepEqual(exitResolution(long, bar), { price: 98, outcome: "sl" });
  assert.equal(exitPrice(short, bar), 102);
  assert.deepEqual(exitResolution(short, bar), { price: 102, outcome: "sl" });
  assert.equal(exitPrice(short, { ...bar, open: 104 }), 104);
  assert.equal(exitPrice(long, { ...bar, low: 99 }), 104);
  assert.deepEqual(exitResolution(long, { ...bar, low: 99 }), { price: 104, outcome: "tp" });
  assert.equal(exitPrice(short, { ...bar, high: 101 }), 96);
  assert.deepEqual(exitResolution(short, { ...bar, high: 101 }), { price: 96, outcome: "tp" });
});

test("flat prices retain one shared $1,000 balance and include every day", () => {
  const bars = flatBars(Date.UTC(2024, 1, 29), 2, 1);
  const days = replay({ BTCUSDT: bars, ETHUSDT: bars, SOLUSDT: bars });
  assert.deepEqual(days, [
    { date: "2024-02-29", balance: 100000, pnl: 0, exits: 0, trades: [] },
    { date: "2024-03-01", balance: 100000, pnl: 0, exits: 0, trades: [] },
  ]);
});

test("records closed short trade details on the close day so daily P&L always matches trade P&L", () => {
  const day1 = Date.UTC(2024, 2, 1);
  const flat = flatBars(day1, 2, 100);
  // Opens at Day 1 22:00 UTC, stays open through Day 1 close, hits TP on Day 2 at 02:00-03:00 UTC (offset 4).
  const btc = shortBreakoutBars(day1, 4, "tp");
  const days = replay({ BTCUSDT: btc, ETHUSDT: flat, SOLUSDT: flat });

  assert.equal(days.length, 2);
  const [firstDay, secondDay] = days;

  // Day 1: no trade closed yet -> $0 realized P&L and 0 trades (never shows unrealized swing mismatch).
  assert.equal(firstDay.date, "2024-03-01");
  assert.equal(firstDay.exits, 0);
  assert.equal(firstDay.pnl, 0);
  assert.equal(firstDay.balance, 100000);
  assert.deepEqual(firstDay.trades, []);

  // Day 2: trade closed via TP -> day P&L matches the exact realized trade P&L.
  assert.equal(secondDay.date, "2024-03-02");
  assert.equal(secondDay.exits, 1);
  assert.equal(secondDay.trades.length, 1);
  const trade = secondDay.trades[0];
  assert.equal(trade.symbol, "BTCUSDT");
  assert.equal(trade.side, "Short");
  assert.equal(trade.leverage, 10);
  assert.equal(trade.outcome, "tp");
  assert.equal(trade.openedAt, day1 + 22 * hour);
  assert.equal(trade.closedAt, day1 + 27 * hour);
  assert.equal(trade.exit, trade.takeProfit);
  assert.ok(trade.takeProfit < trade.entry);
  assert.ok(trade.stopLoss > trade.entry);
  assert.ok(trade.pnl > 0);
  assert.equal(secondDay.pnl, trade.pnl);
  assert.equal(secondDay.balance, 100000 + trade.pnl);
});

test("records stop-loss and period-close trade outcomes and keeps daily totals exact", () => {
  const day1 = Date.UTC(2024, 2, 1);
  const flat = flatBars(day1, 2, 100);

  // Hits SL in the entry candle (Day 1 22:00-23:00 UTC).
  const slDays = replay({ BTCUSDT: shortBreakoutBars(day1, 0, "sl"), ETHUSDT: flat, SOLUSDT: flat });
  const slTrade = slDays[0].trades.find(t => t.outcome === "sl");
  assert.ok(slTrade);
  assert.equal(slTrade.side, "Short");
  assert.equal(slTrade.leverage, 10);
  assert.equal(slTrade.openedAt, day1 + 22 * hour);
  assert.equal(slTrade.closedAt, day1 + 23 * hour);
  assert.ok(slTrade.pnl < 0);
  assert.equal(slDays[0].pnl, slDays[0].trades.reduce((sum, t) => sum + t.pnl, 0));
  assert.equal(slDays[1].pnl, 0);
  assert.deepEqual(slDays[1].trades, []);

  // Held until the end of the final bar -> force-closed with outcome "close" on Day 2.
  const endDays = replay({ BTCUSDT: shortBreakoutBars(day1, 0, "none"), ETHUSDT: flat, SOLUSDT: flat });
  assert.equal(endDays[0].pnl, 0);
  assert.deepEqual(endDays[0].trades, []);
  const closeTrade = endDays[1].trades.find(t => t.outcome === "close");
  assert.ok(closeTrade);
  assert.equal(closeTrade.openedAt, day1 + 22 * hour);
  assert.equal(closeTrade.closedAt, day1 + 48 * hour);
  assert.equal(endDays[1].pnl, closeTrade.pnl);
  assert.equal(endDays[1].balance, 100000 + closeTrade.pnl);
});

test("multi-trade day totals equal the exact sum of closed trades on every day", () => {
  const day1 = Date.UTC(2024, 2, 1);
  const flat = flatBars(day1, 2, 100);
  // Both BTC (TP hit) and ETH (SL hit) close on Day 2 (offsets 4 and 6 after Day 1 22:00 entry).
  const btc = shortBreakoutBars(day1, 4, "tp");
  const eth = shortBreakoutBars(day1, 6, "sl");
  const days = replay({ BTCUSDT: btc, ETHUSDT: eth, SOLUSDT: flat });

  assert.equal(days[0].pnl, 0);
  assert.equal(days[0].exits, 0);
  assert.deepEqual(days[0].trades, []);

  assert.equal(days[1].exits, 2);
  assert.equal(days[1].trades.length, 2);
  const sumPnl = days[1].trades.reduce((sum, t) => sum + t.pnl, 0);
  assert.equal(days[1].pnl, sumPnl);
  assert.equal(days[1].balance, 100000 + sumPnl);
  assert.deepEqual(days[1].trades.map(t => t.outcome), ["tp", "sl"]);
});

test("Option C rules skip weekend entries, reject high-ATR spikes, and cap SL loss at 0.75% of equity", () => {
  // 2024-03-02 is Saturday UTC: breakout bar at 22:00 UTC must be skipped.
  const saturday = Date.UTC(2024, 2, 2);
  const flatSat = flatBars(saturday, 2, 100);
  const satDays = replay({ BTCUSDT: shortBreakoutBars(saturday, 0, "sl"), ETHUSDT: flatSat, SOLUSDT: flatSat });
  assert.equal(satDays[0].exits, 0);
  assert.equal(satDays[1].exits, 0);

  // Weekday (Friday 2024-03-01) stop-loss is sized to <= 0.75% of $1,000 ($7.50).
  const friday = Date.UTC(2024, 2, 1);
  const flatFri = flatBars(friday, 2, 100);
  const slDays = replay({ BTCUSDT: shortBreakoutBars(friday, 0, "sl"), ETHUSDT: flatFri, SOLUSDT: flatFri });
  const slTrade = slDays[0].trades[0];
  assert.ok(slTrade);
  assert.equal(slTrade.outcome, "sl");
  assert.ok(slTrade.pnl < 0 && slTrade.pnl >= -750, `Expected SL loss capped at $7.50, got ${slTrade.pnl / 100}`);

  // High-volatility bars where 1.5× ATR > 2.2% of entry must be skipped instead of clamped.
  const highVol = shortBreakoutBars(friday, 0, "sl").map((bar, idx) =>
    idx >= warmup - 40 && idx <= warmup + 21
      ? { ...bar, high: Number((bar.close + 3.5).toFixed(4)), low: Number((bar.close - 3.5).toFixed(4)) }
      : bar);
  const highVolDays = replay({ BTCUSDT: highVol, ETHUSDT: flatFri, SOLUSDT: flatFri });
  assert.equal(highVolDays[0].exits, 0);
});

test("summarizeBacktest computes drawdown, profit factor, monthly stats, and asset/direction splits", () => {
  const days: Day[] = [
    {
      date: "2026-01-02",
      pnl: 5000,
      balance: 105000,
      exits: 1,
      trades: [{
        symbol: "SOLUSDT", side: "Long", leverage: 10, quantity: 10, entry: 100, exit: 105,
        takeProfit: 105, stopLoss: 97.5, openedAt: Date.UTC(2026, 0, 2, 1), closedAt: Date.UTC(2026, 0, 2, 5),
        pnl: 5000, outcome: "tp",
      }],
    },
    {
      date: "2026-01-10",
      pnl: -10500,
      balance: 94500,
      exits: 1,
      trades: [{
        symbol: "BTCUSDT", side: "Short", leverage: 10, quantity: 0.1, entry: 80000, exit: 81050,
        takeProfit: 78000, stopLoss: 81050, openedAt: Date.UTC(2026, 0, 10, 2), closedAt: Date.UTC(2026, 0, 10, 6),
        pnl: -10500, outcome: "sl",
      }],
    },
    {
      date: "2026-02-05",
      pnl: 20000,
      balance: 114500,
      exits: 1,
      trades: [{
        symbol: "ETHUSDT", side: "Short", leverage: 10, quantity: 1, entry: 2000, exit: 1800,
        takeProfit: 1800, stopLoss: 2100, openedAt: Date.UTC(2026, 1, 5, 3), closedAt: Date.UTC(2026, 1, 5, 9),
        pnl: 20000, outcome: "tp",
      }],
    },
  ];

  const s = summarizeBacktest(days);
  assert.equal(s.startingBalance, 100000);
  assert.equal(s.endingBalance, 114500);
  assert.equal(s.netPnl, 14500);
  assert.equal(Number(s.returnPct.toFixed(2)), 14.5);
  assert.equal(s.peakBalance, 114500);
  assert.equal(s.peakIndex, 3);
  assert.equal(s.maxDrawdownCents, 10500);
  assert.equal(Number(s.maxDrawdownPct.toFixed(2)), 10);
  assert.equal(s.maxDrawdownIndex, 1);
  assert.equal(s.totalTrades, 3);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 1);
  assert.equal(Number(s.profitFactor!.toFixed(2)), 2.38);
  assert.equal(s.greenMonths, 1);
  assert.equal(s.months.length, 2);
  assert.equal(s.months[0].key, "2026-01");
  assert.equal(s.months[0].pnl, -5500);
  assert.equal(s.months[0].longs, 1);
  assert.equal(s.months[0].shorts, 1);
  assert.equal(s.months[1].key, "2026-02");
  assert.equal(s.months[1].pnl, 20000);
  assert.equal(s.byAsset[0].symbol, "ETHUSDT");
  assert.equal(s.byAsset[0].pnl, 20000);
  assert.equal(s.byDirection[0].side, "Short");
  assert.equal(s.byDirection[0].pnl, 9500);
  assert.ok(s.estimatedFeesCents > 0);
});
