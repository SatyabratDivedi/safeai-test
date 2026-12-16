import type { Candle, Environment } from "./types.ts";
import type { ChartInterval } from "./chart-intervals.ts";

export function validPair(value: string | null): value is string {
  return !!value && /^[A-Z0-9]{1,25}USDT$/.test(value);
}

export function validBar(bar: Candle) {
  return (
    Number.isSafeInteger(bar.start) &&
    bar.start > 0 &&
    [bar.open, bar.high, bar.low, bar.close].every((p) => Number.isFinite(p) && p > 0) &&
    bar.high >= Math.max(bar.open, bar.close) &&
    bar.low <= Math.min(bar.open, bar.close) &&
    Number.isFinite(bar.volume) &&
    bar.volume >= 0
  );
}

async function read<T>(env: Environment, path: string, params: Record<string, string>) {
  const host = env === "mainnet" ? "api.bybit.com" : "api-testnet.bybit.com";
  const query = new URLSearchParams({ category: "linear", ...params });
  const response = await fetch(`https://${host}/v5/market/${path}?${query}`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(7500),
  });
  if (!response.ok) throw new Error("Market unavailable");
  const body = await response.json();
  if (body.retCode !== 0 || !body.result) throw new Error("Invalid market response");
  return body.result as T;
}

export async function liveCandles(env: Environment, symbol: string, interval: ChartInterval, before?: number) {
  const data = await read<{ symbol: string; list: string[][] }>(env, "kline", {
    symbol,
    interval: interval.bybit,
    limit: "300",
    ...(before ? { end: String(before - 1) } : {}),
  });
  if (data.symbol !== symbol || !data.list.length) throw new Error("Missing market");
  const bars = data.list
    .reverse()
    .map(([start, open, high, low, close, volume]) => ({
      start: +start,
      open: +open,
      high: +high,
      low: +low,
      close: +close,
      volume: +volume,
    }));
  if (
    bars.some((c, i) => !validBar(c) || c.start % interval.ms || (i && c.start !== bars[i - 1].start + interval.ms)) ||
    (before && bars.at(-1)!.start !== before - interval.ms) ||
    (!before && Math.abs(Date.now() - bars.at(-1)!.start) > interval.ms + 12_000)
  )
    throw new Error("Incomplete history");
  return bars;
}

export async function instruments(env: Environment) {
  type Instrument = { symbol: string; status: string; contractType: string; priceFilter: { tickSize: string } };
  const pairs: Record<string, number> = {};
  let cursor = "";
  for (let i = 0; i < 10; i++) {
    const page = await read<{ list: Instrument[]; nextPageCursor?: string }>(env, "instruments-info", {
      limit: "1000",
      ...(cursor ? { cursor } : {}),
    });
    for (const r of page.list) {
      if (
        validPair(r.symbol) &&
        r.status === "Trading" &&
        r.contractType === "LinearPerpetual" &&
        +r.priceFilter.tickSize > 0
      )
        pairs[r.symbol] = +r.priceFilter.tickSize;
    }
    if (!page.nextPageCursor || cursor === page.nextPageCursor) break;
    cursor = page.nextPageCursor;
  }
  return pairs;
}

export async function fallback(env: Environment, symbol: string) {
  const [book, trades, ticker] = await Promise.all([
    read(env, "orderbook", { symbol, limit: "50" }).catch(() => null),
    read<{ list: Record<string, string>[] }>(env, "recent-trade", { symbol, limit: "50" }).catch(() => null),
    read<{ list: unknown[] }>(env, "tickers", { symbol }).catch(() => null),
  ]);
  return {
    book,
    trades: trades?.list.map((t) => ({ s: t.symbol, i: t.execId, T: +t.time, S: t.side, v: t.size, p: t.price })),
    ticker: ticker?.list[0],
  };
}
