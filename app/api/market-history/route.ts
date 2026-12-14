import { Bybit } from "../../../lib/trading/bybit.ts";
import { chartIntervals } from "../../../lib/trading/chart-intervals.ts";
import { settlementMs, symbols } from "../../../lib/trading/types.ts";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const symbol = symbols.find(item => item === params.get("symbol"));
  const environment = params.get("environment");
  const label = params.get("interval") ?? "5M";
  const interval = chartIntervals.find(item => item.label === label);
  const before = Number(params.get("before"));
  if (!symbol || !interval || (environment !== "mainnet" && environment !== "testnet") ||
      !Number.isSafeInteger(before) || before <= 0 || before % interval.ms || before > Date.now() - settlementMs) {
    return Response.json({ error: "Invalid history request" }, { status: 400 });
  }
  try {
    const candles = await new Bybit(environment).candles(symbol, before, undefined, interval);
    return Response.json(candles, { headers: { "Cache-Control": "public, max-age=3600" } });
  } catch {
    return Response.json({ error: "Earlier candles unavailable" }, { status: 503 });
  }
}
