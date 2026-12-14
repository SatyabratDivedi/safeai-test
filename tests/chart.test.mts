import assert from "node:assert/strict";
import test from "node:test";
import { GET as historyGET } from "../app/api/market-history/route.ts";
import { GET } from "../app/api/liquidations/route.ts";
import { liquidationEstimate } from "../components/trading/format.ts";
import { averages, mergeCandles, spreadLabels, structure, tradeLevels } from "../lib/trading/chart.ts";
import { chartCandles, chartIntervals } from "../lib/trading/chart-intervals.ts";
import { indicators } from "../lib/trading/analysis.ts";
import { intervalMs, type Signal } from "../lib/trading/types.ts";

const candles = Array.from({ length: 300 }, (_, i) => ({
  start: i * intervalMs, open: 100, high: 102 + Math.sin(i), low: 98 + Math.sin(i),
  close: 100 + Math.sin(i), volume: 10,
}));

test("liquidation estimates truncate millions and billions to two decimals", () => {
  assert.equal(liquidationEstimate(999_999), "999,999.00");
  assert.equal(liquidationEstimate(1_000_000), "1.00M");
  assert.equal(liquidationEstimate(22_299_705.04), "22.29M");
  assert.equal(liquidationEstimate(999_999_999), "999.99M");
  assert.equal(liquidationEstimate(1_000_000_000), "1.00B");
  assert.equal(liquidationEstimate(2_349_000_000), "2.34B");
});

test("chart EMAs match worker warmup across ranges without inventing earlier values", () => {
  const expected = indicators(candles);
  for (const count of [12, 48, 144, 288]) {
    for (const { period, values } of averages(candles, count)) {
      assert.equal(values.at(-1), expected[`ema${period}`]);
      assert.equal(values.length, Math.min(count, 301 - period));
    }
  }
  assert.deepEqual(averages(candles.slice(-48), 48)[2].values, []);
  const extended = [...candles.map(c => ({ ...c, start: c.start - 300 * intervalMs, close: 95 })), ...candles];
  for (const { period, values } of averages(extended, extended.length, candles.length)) {
    assert.equal(values.length, extended.length - period + 1);
    assert.equal(values.at(-1), expected[`ema${period}`]);
  }
});

test("only confirmed alternating swing points are drawn and clustered tags stay distinct", () => {
  const pivots = structure(candles.slice(-48));
  assert.ok(pivots.length > 2);
  pivots.forEach((pivot, i) => {
    assert.ok(pivot.index >= 2 && pivot.index <= 45);
    if (i) assert.notEqual(pivot.high, pivots[i - 1].high);
  });
  const tags = spreadLabels([178, 179, 180, 177, 176, 175, 174].map(y => ({ y })));
  tags.forEach(({ tag }, i) => {
    assert.ok(tag >= 0 && tag <= 180);
    if (i) assert.ok(tag - tags[i - 1].tag >= 16);
  });
});

test("trade zones prefer open positions and reject mismatched or stale decisions", () => {
  const signal: Signal = { symbol: "BTCUSDT", status: "Skipped", detail: null,
    candleClose: new Date(300 * intervalMs).toISOString(),
    decision: { action: "SHORT", symbol: "BTCUSDT", entry_price: 100, take_profit: 97, stop_loss: 102,
      risk_reward_ratio: 1.5, confidence: 80, reasoning: "Test" } };
  const latest = candles.at(-1)!;
  assert.equal(tradeLevels("BTCUSDT", latest, [], signal)?.takeProfit, 97);
  assert.equal(tradeLevels("BTCUSDT", candles[298], [], signal), null);
  assert.equal(tradeLevels("ETHUSDT", latest, [], signal), null);
  assert.equal(tradeLevels("BTCUSDT", latest, [{ side: "Long", size: 1, entry: 99, stopLoss: 95,
    takeProfit: null, unrealizedPnl: 1 }], signal)?.takeProfit, null);
  signal.decision!.action = "HOLD";
  assert.equal(tradeLevels("BTCUSDT", latest, [], signal), null);
});

test("public heatmap shares requests, includes both sides and rejects expired levels", async t => {
  const now = Date.now();
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({
    updatedAt: now, symbol: "BTC", clusters: [
      { price: 100, side: "long_liquidated", est_notional: 400 },
      { price: 110, side: "short_liquidated", est_notional: 500 },
      { price: 110, side: "short", est_notional: 100 },
    ],
  }));
  const load = (symbol = "BTCUSDT") => GET(new Request(`http://localhost/api/liquidations?symbol=${symbol}`));
  assert.equal((await load("OTHER")).status, 400);
  const [result] = await Promise.all([load(), load()]);
  assert.equal(upstream.mock.callCount(), 1);
  assert.deepEqual((await result.json()).levels, [
    { price: 100, side: "Long", intensity: 400 }, { price: 110, side: "Short", intensity: 500 },
  ]);
  assert.equal((await load("ETHUSDT")).status, 503);
  t.mock.method(Date, "now", () => now + intervalMs + 1);
  assert.equal((await load()).status, 503);
});

test("history pages join the rolling snapshot without duplicate candles or gaps", () => {
  const older = candles.slice(0, 150);
  const newer = candles.slice(150);
  assert.deepEqual(mergeCandles(older, newer), candles);
  const corrected = { ...candles[150], volume: 25 };
  assert.deepEqual(mergeCandles(candles, [corrected, ...newer.slice(1)]),
    [...older, corrected, ...newer.slice(1)]);
  assert.deepEqual(mergeCandles(older, newer.slice(1)), newer.slice(1));
});

test("history validates the cursor and requests the preceding closed candles on the selected feed", async t => {
  const before = 600 * intervalMs;
  const upstream = t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.hostname, "api-testnet.bybit.com");
    assert.equal(url.searchParams.get("end"), String(before - 1));
    assert.equal(url.searchParams.get("interval"), "5");
    const list = candles.map(c => [c.start + 300 * intervalMs, c.open, c.high, c.low, c.close, c.volume].map(String));
    return Response.json({ retCode: 0, time: Date.now(), result: { symbol: "BTCUSDT", list: list.reverse() } });
  });
  const load = (cursor: number, feed = "testnet") => historyGET(new Request(
    `http://localhost/api/market-history?symbol=BTCUSDT&environment=${feed}&before=${cursor}`));
  assert.equal((await load(before + 1)).status, 400);
  assert.equal((await load(before, "unknown")).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  const page = await (await load(before)).json();
  assert.equal(page.length, 300);
  assert.equal(page.at(-1).start, before - intervalMs);
});

test("each selector creates one OHLCV candle per UTC interval and keeps the forming candle", () => {
  const sizes = { "5M": 1, "1H": 12, "4H": 48, "12H": 144, "24H": 288 };
  for (const interval of chartIntervals) {
    const size = sizes[interval.label];
    const source = candles.slice(0, size);
    const bars = chartCandles(candles.slice(0, size + 1), interval.ms);
    assert.deepEqual(bars, [{
      start: 0, open: source[0].open, high: Math.max(...source.map(c => c.high)),
      low: Math.min(...source.map(c => c.low)), close: source.at(-1)!.close, volume: size * 10,
    }, candles[size]]);
  }
});

test("daily snapshots skip a truncated first day and replace the current day on refresh", () => {
  const day = 86_400_000;
  const previous = chartCandles(candles.slice(0, 289), day);
  const update = chartCandles(candles.slice(1), day);
  assert.equal(update.length, 1);
  assert.equal(update[0].start, day);
  assert.equal(update[0].volume, 120);
  assert.deepEqual(mergeCandles(previous, update, day), chartCandles(candles, day));
});

test("history uses the selected Bybit interval and rejects misaligned cursors", async t => {
  const codes = { "5M": "5", "1H": "60", "4H": "240", "12H": "720", "24H": "D" };
  const upstream = t.mock.method(globalThis, "fetch", async (url: URL) => {
    const interval = chartIntervals.find(i => codes[i.label] === url.searchParams.get("interval"))!;
    const list = candles.map((c, i) => [i * interval.ms, c.open, c.high, c.low, c.close, c.volume].map(String));
    return Response.json({ retCode: 0, time: Date.now(), result: { symbol: "BTCUSDT", list: list.reverse() } });
  });
  const load = (label: string, before: number) => historyGET(new Request(
    `http://localhost/api/market-history?symbol=BTCUSDT&environment=mainnet&interval=${label}&before=${before}`));
  assert.equal((await load("2H", 300 * intervalMs)).status, 400);
  assert.equal((await load("24H", 301 * intervalMs)).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  for (const { label, ms } of chartIntervals) {
    const page = await (await load(label, 300 * ms)).json();
    assert.equal(page.length, 300);
    assert.equal(page.at(-1).start, 299 * ms);
    const url = upstream.mock.calls.at(-1)!.arguments[0];
    assert.ok(url instanceof URL);
    assert.equal(url.searchParams.get("interval"), codes[label]);
  }
});
