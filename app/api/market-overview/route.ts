import { Bybit } from "../../../lib/trading/bybit.ts";
import { marketOverview } from "../../../lib/trading/overview.ts";
import type { OverviewSnapshot } from "../../../lib/trading/overview.ts";
import { intervalMs, settlementMs, symbols } from "../../../lib/trading/types.ts";

const exchange = new Bybit("mainnet");
let cache: { closeAt: number; retryAt: number; result: Promise<OverviewSnapshot> } | undefined;

async function load(closeAt: number): Promise<OverviewSnapshot> {
  const markets: OverviewSnapshot["markets"] = {};
  await Promise.all(symbols.map(async (symbol) => {
    try {
      const candles = await exchange.candles(symbol, closeAt);
      markets[symbol] = { ...marketOverview(candles), warmup: candles.slice(0, -288), candles: candles.slice(-288) };
    } catch (error) {
      console.warn("Market overview unavailable", symbol, error);
    }
  }));
  return { closeAt, markets };
}

export async function GET() {
  const now = Date.now();
  const closeAt = Math.floor((now - settlementMs) / intervalMs) * intervalMs;
  // Share the in-flight request and keep complete results until the next close.
  if (!cache || cache.closeAt !== closeAt || now >= cache.retryAt) {
    cache = { closeAt, retryAt: Infinity, result: load(closeAt) };
  }
  const entry = cache;
  const snapshot = await entry.result;
  if (Object.keys(snapshot.markets).length < symbols.length && entry.retryAt === Infinity) {
    entry.retryAt = Date.now() + 15_000;
  }
  return Response.json(snapshot, { headers: { "Cache-Control": "no-store" } });
}
