import { Bybit } from "../../../lib/trading/bybit.ts";
import { detail } from "../../../lib/trading/errors.ts";
import { period, replay, warmup, type Day } from "../../../lib/trading/backtest.ts";
import { chartIntervals } from "../../../lib/trading/chart-intervals.ts";
import { strategyIntervalMs as hour, symbols, type Candle, type Symbol } from "../../../lib/trading/types.ts";

async function simulate(start: number, end: number) {
  const exchange = new Bybit("mainnet");
  const history = {} as Record<Symbol, Candle[]>;
  const interval = chartIntervals.find(item => item.ms === hour)!;
  await Promise.all(symbols.map(async symbol => {
    const bars: Candle[] = [];
    for (let cursor = end; cursor > start - warmup * hour;) {
      const count = Math.min(1000, (cursor - start) / hour + warmup);
      const batch = await exchange.candles(symbol, cursor, count, interval);
      if (batch.length !== count) throw new Error("Incomplete history");
      bars.unshift(...batch);
      cursor -= count * hour;
    }
    history[symbol] = bars;
  }));
  return replay(history);
}

let cached: { end: number; result: Promise<Day[]>; expires: number } | undefined;

export async function GET() {
  const { start, end } = period(new Date());
  if (!cached || cached.end !== end || cached.expires <= Date.now()) {
    cached = { end, result: simulate(start, end), expires: Infinity };
  }
  const current = cached;
  try {
    return Response.json(await current.result, { headers: { "Cache-Control": "public, max-age=300" } });
  } catch (error) {
    if (current.expires === Infinity) console.warn("Backtest failed", detail(error));
    current.expires = Math.min(current.expires, Date.now() + 5000);
    return Response.json({ error: "Bybit history unavailable" }, { status: 503 });
  }
}
