import { Bybit } from "../../../lib/trading/bybit.ts";
import { liveCandles, validPair } from "../../../lib/trading/public-feed.ts";
import { displayIntervals } from "../../../lib/trading/chart-intervals.ts";
import { settlementMs, symbols } from "../../../lib/trading/types.ts";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const symbol = params.get("symbol");
  const environment = params.get("environment");
  const label = params.get("interval") ?? "5M";
  const interval = displayIntervals.find(item => item.label === label);
  const before = Number(params.get("before"));
  if (!validPair(symbol) || !interval || (environment !== "mainnet" && environment !== "testnet") ||
      !Number.isSafeInteger(before) || before <= 0 || before % interval.ms || before > Date.now() - settlementMs) {
    return Response.json({ error: "Invalid history request" }, { status: 400 });
  }
  try {
    const tracked = symbols.find(item => item === symbol);
    const candles = tracked ? await new Bybit(environment).candles(tracked, before, undefined, interval)
      : await liveCandles(environment, symbol, interval, before);
    return Response.json(candles, { headers: { "Cache-Control": "public, max-age=3600" } });
  } catch {
    return Response.json({ error: "Earlier candles unavailable" }, { status: 503 });
  }
}
