import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../app/api/market-overview/route.ts";
import { Bybit } from "../lib/trading/bybit.ts";
import { marketOverview } from "../lib/trading/overview.ts";
import { intervalMs, settlementMs, symbols } from "../lib/trading/types.ts";

function history(direction: number, volume: number) {
  let price = 100;
  return Array.from({ length: 300 }, (_, i) => {
    if (direction !== 0 && i >= 220) {
      price += direction * (i % 3 === 0 ? -0.35 : 0.3);
    }
    const close = i === 299 && direction !== 0 ? price + direction * 1 : price;
    return {
      start: i * intervalMs, open: close, high: close + 0.5, low: close - 0.5,
      close, volume: i === 299 ? volume : 10,
    };
  });
}

test("overview requires breakout, trend strength (ADX), and above-average volume for directional watch labels", () => {
  const bull = marketOverview(history(1, 11));
  assert.ok(bull.adx14 >= 22);
  assert.equal(bull.assessment, "Watch for LONG");
  assert.equal(marketOverview(history(-1, 11)).assessment, "Watch for SHORT");
  const low = marketOverview(history(-1, 10));
  assert.equal(low.trend, "Bearish");
  assert.equal(low.volumeRatio, 1);
  assert.equal(low.assessment, "HOLD");
  const flat = marketOverview(history(0, 0).map(c => ({ ...c, volume: 0 })));
  assert.equal(flat.volumeRatio, null);
  assert.equal(flat.adx14, 0);
  assert.equal(flat.trend, "Mixed");
  assert.equal(flat.assessment, "HOLD");
  // Higher-timeframe 4H conflict must veto directional watch labels
  assert.equal(marketOverview(history(1, 11), history(-1, 11)).assessment, "HOLD");
  assert.equal(marketOverview(history(-1, 11), history(1, 11)).assessment, "HOLD");
});

test("public overview shares requests and refreshes after the next candle settles", async (t) => {
  let now = 301 * intervalMs + settlementMs - 1;
  t.mock.method(Date, "now", () => now);
  const candles = t.mock.method(Bybit.prototype, "candles", async () => history(1, 12));
  const [response] = await Promise.all([GET(), GET()]);
  const snapshot = await response.json();
  assert.equal(snapshot.closeAt, 300 * intervalMs);
  assert.deepEqual(Object.keys(snapshot.markets), [...symbols]);
  assert.deepEqual(snapshot.markets.BTCUSDT.candles, history(1, 12).slice(-288));
  assert.equal(candles.mock.callCount(), 3);
  now += 1;
  assert.equal((await (await GET()).json()).closeAt, 301 * intervalMs);
  assert.equal(candles.mock.callCount(), 6);
});
