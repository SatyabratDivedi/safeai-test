import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../app/api/market-overview/route.ts";
import { Bybit } from "../lib/trading/bybit.ts";
import { marketOverview } from "../lib/trading/overview.ts";
import { intervalMs, settlementMs, symbols } from "../lib/trading/types.ts";

function history(direction: number, volume: number) {
  return Array.from({ length: 300 }, (_, i) => {
    const close = 100 + direction * (i === 299 ? 4 : i % 2);
    return { start: i * intervalMs, open: close, high: close + 1, low: close - 1,
      close, volume: i === 299 ? volume : 10 };
  });
}

test("overview requires above-average volume for directional watch labels", () => {
  assert.equal(marketOverview(history(1, 11)).assessment, "Watch for LONG");
  assert.equal(marketOverview(history(-1, 11)).assessment, "Watch for SHORT");
  const low = marketOverview(history(-1, 10));
  assert.equal(low.trend, "Bearish");
  assert.equal(low.volumeRatio, 1);
  assert.equal(low.assessment, "HOLD");
  const flat = marketOverview(history(0, 0).map(c => ({ ...c, volume: 0 })));
  assert.equal(flat.volumeRatio, null);
  assert.equal(flat.trend, "Mixed");
  assert.equal(flat.assessment, "HOLD");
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
