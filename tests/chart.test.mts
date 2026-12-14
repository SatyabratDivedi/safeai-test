import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../app/api/liquidations/route.ts";
import { averages, spreadLabels, structure, tradeLevels } from "../lib/trading/chart.ts";
import { indicators } from "../lib/trading/analysis.ts";
import { intervalMs, type Signal } from "../lib/trading/types.ts";

const candles = Array.from({ length: 300 }, (_, i) => ({
  start: i * intervalMs, open: 100, high: 102 + Math.sin(i), low: 98 + Math.sin(i),
  close: 100 + Math.sin(i), volume: 10,
}));

test("chart EMAs match worker warmup across ranges without inventing earlier values", () => {
  const expected = indicators(candles);
  for (const count of [12, 48, 144, 288]) {
    for (const { period, values } of averages(candles, count)) {
      assert.equal(values.at(-1), expected[`ema${period}`]);
      assert.equal(values.length, Math.min(count, 301 - period));
    }
  }
  assert.deepEqual(averages(candles.slice(-48), 48)[2].values, []);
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
