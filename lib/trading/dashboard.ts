import { Bybit } from "./bybit.ts";
import { detail } from "./errors.ts";
import { unseal, type Account } from "./store.ts";
import { freshnessMs, intervalMs, settlementMs, symbols, type Candle, type DashboardSnapshot, type Environment, type Symbol } from "./types.ts";

// Only the worker may persist a snapshot or advance the trading heartbeat.
export function dashboardSnapshot(stored: DashboardSnapshot | null, environment: Environment, account?: Account) {
  if (stored && Date.now() - stored.updatedAt < freshnessMs) return stored;
  return readSnapshot(environment, account);
}

const chartCache = new Map<string, { closeAt: number; candles: Candle[] }>();

async function chart(exchange: Bybit, symbol: Symbol, now: number) {
  const closeAt = Math.floor((now - settlementMs) / intervalMs) * intervalMs;
  const key = `${exchange.environment}:${symbol}`;
  const cached = chartCache.get(key);
  if (cached?.closeAt === closeAt) return cached.candles;
  const candles = await exchange.candles(symbol, closeAt);
  chartCache.set(key, { closeAt, candles });
  return candles;
}

export async function readSnapshot(environment: Environment, account?: Account): Promise<DashboardSnapshot> {
  const exchange = new Bybit(environment);
  const issues: string[] = [];
  const capture = async <T>(label: string, promise: Promise<T>) => {
    try {
      return await promise;
    } catch (error) {
      issues.push(`${label} · ${detail(error)}`);
      return null;
    }
  };
  const quotes = capture("Market data", exchange.tickers());
  let signed: Bybit | undefined;
  if (account) {
    try {
      signed = new Bybit(environment, unseal(account));
    } catch {
      issues.push("Bybit credentials could not be decrypted.");
    }
  }
  const positionData = signed
    ? Promise.all(symbols.map((symbol) => capture(symbol, signed.positions(symbol)))) : null;
  const balance = signed ? capture("USDT wallet", signed.marginMode().then((mode) => signed.balance(mode === "ISOLATED_MARGIN"))) : null;
  const charts = Promise.all(symbols.map((symbol) => capture(`${symbol} chart`, chart(exchange, symbol, Date.now()))));
  const [allQuotes, allPositions, wallet, history] = await Promise.all([quotes, positionData, balance, charts]);
  return {
    updatedAt: Date.now(), balance: wallet, issues,
    assets: symbols.map((symbol, i) => ({ symbol, ticker: allQuotes?.get(symbol) ?? null,
      positions: allPositions?.[i]?.positions ?? null, candles: history[i] ?? [] })),
  };
}
