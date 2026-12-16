import assert from "node:assert/strict";
import test from "node:test";
import { GET as feed } from "../app/api/market-feed/route.ts";
import { Bybit } from "../lib/trading/bybit.ts";
import { chartIntervals, displayIntervals } from "../lib/trading/chart-intervals.ts";
import { activity } from "../lib/trading/events.ts";
import { indicators } from "../lib/trading/indicators.ts";
import { aggregate, Book, marketStream, mergePrints, retryMs, type Print } from "../lib/trading/market-stream.ts";
import { performance, replayHistory, roundTrip, uniqueCloses } from "../lib/trading/performance.ts";
import { chartStudies } from "../lib/trading/studies.ts";
import { accountScope } from "../lib/trading/terminal-history.ts";
import {
  defaults,
  strategyIntervalMs,
  symbols,
  type AccountRecords,
  type ClosedPnl,
  type Dashboard,
  type LedgerEntry,
  type PerformanceHistory,
} from "../lib/trading/types.ts";

const scope = accountScope("testnet", "fixture");
const close: ClosedPnl = {
  symbol: "BTCUSDT",
  orderId: "exit",
  quantity: 1,
  pnl: 9,
  closedAt: new Date(240000).toISOString(),
  details: { entry: 100, exit: 110, side: "Long", fees: 1, reason: null },
};
const entry: LedgerEntry = {
  id: "1",
  at: 140000,
  symbol: "BTCUSDT",
  category: "linear",
  orderId: "open",
  type: "TRADE",
  change: -0.5,
  fee: 0.5,
  funding: null,
  size: 1,
  qty: 1,
  price: 100,
  side: "Buy",
};
const ledger: AccountRecords = {
  scope,
  start: 1,
  end: 400000,
  orders: [],
  transactions: [
    entry,
    { ...entry, id: "2", at: 180000, orderId: "", type: "SETTLEMENT", funding: -0.25, fee: null, change: -0.25 },
    { ...entry, id: "3", at: 240000, orderId: "exit", side: "Sell", size: 0, price: 110, change: 9.5 },
  ],
};
const history: PerformanceHistory = {
  scope,
  truncated: false,
  synced: 300000,
  closed: [close, close],
  samples: [
    { at: 100000, equity: 100, wallet: 100, realized: 10, unrealized: 0 },
    { at: 200000, equity: 210, wallet: 200, realized: 10, unrealized: 10 },
    { at: 300000, equity: 158.75, wallet: 158.75, realized: 18.75, unrealized: 0 },
  ],
};

test("observed P&L excludes deposits and withdrawals, counts fees and funding only once", () => {
  const p = performance(history, ledger);
  assert.equal(p.current?.["Net P&L"], 8.75);
  assert.equal(p.current?.ROI, 8.75);
  assert.equal(p.fees, 1);
  assert.equal(p.funding, -0.25);
  assert.equal(p.stats?.wins, 1);
  assert.equal(p.stats?.winRate, 100);
  assert.equal(p.peak, 210);
  assert.ok(Math.abs(p.drawdown! + 125 / 110) < 1e-10);
  assert.equal(roundTrip(close, ledger, [])?.at, entry.at);
  assert.equal(roundTrip(close, ledger, [])?.funding, -0.25);
  assert.equal(roundTrip({ ...close, quantity: 0.5 }, ledger, []), undefined);
});

test("missing baselines, incomplete ledgers, truncated history and zero capital are not fabricated", () => {
  assert.equal(performance({ ...history, samples: null }).first, undefined);
  assert.equal(performance({ ...history, samples: history.samples!.slice(-1) }).current?.ROI, null);
  assert.equal(
    performance({ ...history, samples: history.samples!.map((s) => ({ ...s, realized: null })) }).current?.["Net P&L"],
    null,
  );
  assert.equal(
    performance({ ...history, samples: history.samples!.map((s) => ({ ...s, equity: 0 })) }).current?.ROI,
    null,
  );
  assert.equal(performance(history, { ...ledger, start: 150000 }).fees, null);
  assert.equal(performance({ ...history, synced: null }).stats, null);
  assert.equal(performance({ ...history, truncated: true }).first, undefined);
  assert.equal(performance({ ...history, closed: [] }).stats?.winRate, null);
  assert.equal(performance({ ...history, closed: [{ ...close, pnl: 0 }] }).stats?.flat, 1);
});

test("account identity includes network, mismatched records cannot affect performance", () => {
  const other = accountScope("mainnet", "fixture");
  assert.notEqual(scope, other);
  assert.notEqual(scope, accountScope("testnet", "second"));
  assert.equal(performance(history, { ...ledger, scope: other }).fees, null);
  const updated = { ...close, pnl: 8, closedAt: new Date(250000).toISOString() };
  assert.deepEqual(uniqueCloses([updated, close, updated]), [updated]);
});

test("simulation windows start at the known cash balance and finish at the last simulated close", () => {
  const h = replayHistory([{ date: "2026-01-01", pnl: 0, balance: 100000, exits: 0, trades: [] }], 1);
  assert.equal(h.samples![1].at - h.samples![0].at, 3600000);
  assert.equal(performance(h).current?.["Net P&L"], 0);
  assert.equal(performance(h).first?.equity, 1000);
});

test("book applies insert, change, delete and reset with sorted cumulative buckets", () => {
  const book = new Book();
  const frame = {
    s: "BTCUSDT",
    u: 7,
    seq: 12,
    b: [
      ["100", "1"],
      ["99.5", "1"],
    ],
    a: [
      ["100.1", "1"],
      ["100.2", "2"],
    ],
  } as const;
  const base = {
    ...frame,
    b: [
      ["100", "1"],
      ["99.5", "1"],
    ] as [string, string][],
    a: [
      ["100.1", "1"],
      ["100.2", "2"],
    ] as [string, string][],
  };
  assert.equal(book.apply(base, false), false);
  assert.equal(book.apply(base, true), true);
  assert.equal(
    book.apply(
      {
        ...base,
        u: 8,
        seq: 13,
        b: [
          ["100", "2"],
          ["99.5", "0"],
          ["98", "3"],
        ],
        a: [],
      },
      false,
    ),
    true,
  );
  assert.deepEqual(aggregate(book.bids, 0.1, false, 6), [
    { price: 100, qty: 2, total: 2 },
    { price: 98, qty: 3, total: 5 },
  ]);
  assert.deepEqual(aggregate(book.asks, 1, true, 6), [{ price: 101, qty: 3, total: 3 }]);
  assert.equal(book.apply({ ...base, u: 10, seq: 15 }, false), false);
  assert.equal(book.apply({ ...base, u: 1, seq: 1 }, true), true);
  assert.equal(book.bids.has(98), false);
  assert.equal(book.apply({ ...base, u: 2, seq: 2, b: [["101", "2"]] }, false), false);
});

test("public trades are deduplicated, bounded, symbol-specific and sorted at millisecond precision", () => {
  const rows: Print[] = Array.from({ length: 130 }, (_, i) => ({
    T: 9000 + i,
    i: String(i),
    s: "ETHUSDT",
    S: "Buy",
    p: "12",
    v: "1",
  }));
  const merged = mergePrints("ETHUSDT", rows, [rows[129], { ...rows[0], T: 10000, s: "BTCUSDT" }]);
  assert.equal(merged.length, 100);
  assert.equal(merged[0].T, 9129);
  assert.equal(merged[1].T, 9128);
});

test("shared socket reconnects after gaps, replaces book on snapshot, and cleans up on a market change", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  t.mock.method(globalThis, "fetch", async () => Response.error());
  const sockets: Fake[] = [];
  class Fake {
    readyState = 1;
    sent: string[] = [];
    onopen = () => {};
    onclose = () => {};
    onmessage = (_: unknown) => {};
    constructor() {
      sockets.push(this);
    }
    send(message: string) {
      this.sent.push(message);
    }
    close() {
      this.readyState = 3;
      this.onclose();
    }
    sendBook(s: string, u: number, type: string) {
      this.onmessage({
        data: JSON.stringify({
          topic: "orderbook.50." + s,
          type,
          ts: Date.now(),
          data: { s, u, seq: 100 + u, b: [["2", "1"]], a: [["3", "2"]] },
        }),
      });
    }
  }
  const socket = globalThis.WebSocket;
  globalThis.WebSocket = Fake as unknown as typeof WebSocket;
  t.after(() => {
    globalThis.WebSocket = socket;
  });
  const stream = marketStream("testnet", "ETHUSDT", chartIntervals[0]);
  const stop = stream.connect();
  sockets[0].onopen();
  assert.match(sockets[0].sent[0], /publicTrade.ETHUSDT/);
  sockets[0].sendBook("ETHUSDT", 1, "snapshot");
  t.mock.timers.tick(160);
  assert.equal(stream.get().status, "Live");
  sockets[0].sendBook("ETHUSDT", 3, "delta");
  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  sockets[1].onopen();
  sockets[1].sendBook("ETHUSDT", 20, "snapshot");
  t.mock.timers.tick(160);
  assert.equal(stream.get().book?.update, 20);
  stop();
  const other = marketStream("testnet", "SOLUSDT", chartIntervals[0]);
  const done = other.connect();
  sockets[2].onopen();
  assert.match(sockets[2].sent[0], /orderbook.50.SOLUSDT/);
  sockets[1].sendBook("ETHUSDT", 21, "delta");
  t.mock.timers.tick(160);
  assert.equal(other.get().book, null);
  done();
  t.mock.timers.tick(32000);
  assert.equal(sockets.length, 3);
  assert.deepEqual([0, 1, 2, 9].map(retryMs), [1000, 2000, 4000, 30000]);
});

test("an order acknowledgement never creates an entry or a confirmed fill", () => {
  const signal = {
    symbol: "BTCUSDT" as const,
    candleClose: new Date().toISOString(),
    status: "Submitted",
    decision: null,
    detail: null,
  };
  const data: Dashboard = {
    authenticated: true,
    configured: true,
    settings: defaults,
    connected: { mainnet: false, testnet: true },
    running: false,
    workerAt: null,
    snapshot: null,
    decisions: [],
    pnl: [],
    currentSignals: [signal],
  };
  assert.deepEqual(
    activity(data).map((r) => r.tag),
    ["ORDER PENDING"],
  );
  assert.equal(activity({ ...data, pnl: [close, close] }).filter((e) => e.tag === "EXIT").length, 1);
});

test("partial IOC fills and confirmed exit triggers use only records for this account", () => {
  const signal = {
    symbol: "BTCUSDT" as const,
    candleClose: new Date(120000).toISOString(),
    status: "Executed",
    decision: null,
    detail: null,
  };
  const data: Dashboard = {
    authenticated: true,
    configured: true,
    settings: defaults,
    scope,
    connected: { mainnet: false, testnet: true },
    running: false,
    workerAt: null,
    snapshot: null,
    decisions: [{ ...signal, filledQuantity: "0.5", orderStatus: "PartiallyFilledCanceled" }],
    pnl: [close, close],
    currentSignals: [signal],
  };
  const order = {
    symbol: close.symbol,
    id: close.orderId,
    at: 130000,
    type: "Market",
    side: "Sell",
    quantity: 1,
    filled: 1,
    status: "Filled",
    price: null,
    average: 110,
    reduceOnly: true,
    trigger: "TakeProfit",
  };
  const tags = (records: AccountRecords) => activity(data, records).map((e) => e.tag);
  assert.deepEqual(tags({ ...ledger, orders: [order] }), ["TAKE PROFIT", "PARTIAL FILL"]);
  assert.deepEqual(tags({ ...ledger, orders: [{ ...order, trigger: "StopLoss" }] }), ["STOP LOSS", "PARTIAL FILL"]);
  assert.deepEqual(tags({ ...ledger, orders: [{ ...order, filled: 0 }] }), ["EXIT", "PARTIAL FILL"]);
  assert.deepEqual(tags({ ...ledger, orders: [order], scope: accountScope("mainnet", "fixture") }), [
    "EXIT",
    "PARTIAL FILL",
  ]);
});

test("dashboard order/transaction endpoints issue signed GET only and handle bad exchange results", async (t) => {
  const exchange = new Bybit("testnet", { key: "fixture", secret: "fixture" });
  const calls = t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.hostname, "api-testnet.bybit.com");
    assert.equal(init.method, "GET");
    const row = {
      id: "a",
      symbol: "BTCUSDT",
      currency: "USDT",
      fee: "0.1",
      funding: "-0.2",
      transactionTime: "123",
      change: "-0.3",
    };
    return Response.json({ retCode: 0, result: { list: [row, row] } });
  });
  const rows = await exchange.transactions(1, 456);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].funding, -0.2);
  calls.mock.mockImplementation(async () => Response.error());
  await assert.rejects(exchange.accountOrders(true, 1, 456), /HTTP/);
});

test("watch-only public feed rejects malformed, stale and unsupported requests without expanding strategy markets", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.error());
  const read = (s: string) =>
    feed(new Request("http://localhost/api/market-feed?environment=testnet&interval=1M&symbol=" + s));
  assert.equal((await read("ETH/USDT")).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  assert.equal((await read("XRPUSDT")).status, 503);
  const current = Math.floor(Date.now() / 60000) * 60000;
  const klines = (start: number) =>
    Response.json({
      retCode: 0,
      result: {
        symbol: "XRPUSDT",
        list: [[String(start), "2", "3", "1", "2.5", "4"]],
      },
    });
  upstream.mock.mockImplementation(async () => klines(current - 180000));
  assert.equal((await read("XRPUSDT")).status, 503);
  upstream.mock.mockImplementation(async () => klines(current));
  assert.equal((await read("XRPUSDT")).status, 200);
  assert.deepEqual([...symbols], ["BTCUSDT", "ETHUSDT", "SOLUSDT"]);
  assert.equal(chartIntervals[1].ms, strategyIntervalMs);
  assert.ok(displayIntervals.some((i) => i.ms === 60000));
});

test("read-only chart studies reuse strategy RSI, EMA and MACD definitions", () => {
  const bars = Array.from({ length: 300 }, (_, i) => ({
    start: i * 60000,
    open: 12,
    close: 12 + Math.sin(i),
    high: 13,
    low: 11,
    volume: 1,
  }));
  const expected = indicators(bars);
  const studies = chartStudies(bars, ["RSI", "EMA 50", "MACD", "VWAP", "Bollinger Bands"]);
  const value = (key: string) => studies.find((s) => s.id === key)!.values.at(-1)!;
  assert.equal(value("EMA 50"), expected.ema50);
  assert.ok(Math.abs(value("RSI 14") - expected.rsi14) < 1e-8);
  assert.equal(value("MACD"), expected.macd.line);
  assert.ok(value("BB+") > value("VWAP 20"));
});
