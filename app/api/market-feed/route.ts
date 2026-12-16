import { displayIntervals } from "../../../lib/trading/chart-intervals.ts";
import { fallback, instruments, liveCandles, validPair } from "../../../lib/trading/public-feed.ts";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const env = params.get("environment"),
    symbol = params.get("symbol");
  const interval = displayIntervals.find((i) => i.label === params.get("interval"));
  const invalid = () => Response.json({ error: "Invalid market request" }, { status: 400 });
  if (env !== "mainnet" && env !== "testnet") return invalid();
  try {
    if (params.get("feed") === "pairs")
      return Response.json(await instruments(env), {
        headers: { "Cache-Control": "public, max-age=300" },
      });
    if (!validPair(symbol)) return invalid();
    if (params.get("feed") === "snapshot") return Response.json(await fallback(env, symbol));
    if (!interval) return invalid();
    return Response.json(await liveCandles(env, symbol, interval));
  } catch {
    return Response.json({ error: "Public market feed unavailable" }, { status: 503 });
  }
}
