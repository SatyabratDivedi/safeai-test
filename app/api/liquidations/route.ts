import { liquidationMap } from "../../../lib/trading/liquidation.ts";
import { intervalMs, symbols, type Symbol } from "../../../lib/trading/types.ts";

const cache = new Map<Symbol, { expires: number; request: ReturnType<typeof liquidationMap> }>();

export async function GET(request: Request) {
  const ticker = new URL(request.url).searchParams.get("symbol");
  const symbol = symbols.find(item => item === ticker);
  if (!symbol) return Response.json({ error: "Unsupported market" }, { status: 400 });

  const now = Date.now();
  let entry = cache.get(symbol);
  if (!entry || now >= entry.expires) {
    entry = { expires: now + 60_000, request: liquidationMap(symbol) };
    cache.set(symbol, entry);
  }
  const snapshot = await entry.request.catch(() => null);
  const headers = { "Cache-Control": "no-store" };
  if (!snapshot || Date.now() - snapshot.updatedAt > intervalMs) {
    return Response.json({ error: "No fresh heatmap" }, { status: 503, headers });
  }
  return Response.json(snapshot, { headers });
}
