import { setTimeout as sleep } from "node:timers/promises";
import { intervalMs } from "./types.ts";
import type { Candle, Decision, Symbol, Ticker } from "./types.ts";

type Level = { price: number; intensity: number };
export type LiquidationProfile = { updatedAt: number; levels: Level[] };
export type LiquidationSetup = {
  source: "MarginPad";
  state: "watching" | "breakout" | "rejected";
  level: number;
  intensity: number;
  updatedAt: number;
  referencePrice: number;
  sweepHigh: number;
};

const validPrice = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

async function fetchClusters(url: URL, sweepStart: number) {
  for (let attempt = 0; ; attempt++) {
    const remaining = sweepStart - Date.now();
    if (remaining <= 0) throw new Error("MarginPad heatmap must be captured before the five-minute candle started.");
    const response = await fetch(url, {
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(Math.min(8_000, remaining)),
    }).catch(() => null);
    if (response?.ok) return response;

    const transient = !response || [500, 502, 503, 504].includes(response.status);
    const retryAfter = response?.headers.get("retry-after");
    const delay = retryAfter ? Math.max(1_000, Number(retryAfter) * 1_000) : 1_000 * (attempt + 1);
    await response?.body?.cancel().catch(() => {});
    if (!transient || attempt >= 2 || !Number.isFinite(delay) || Date.now() + delay >= sweepStart) {
      throw new Error(response ? `MarginPad heatmap request failed (HTTP ${response.status}).`
        : "MarginPad heatmap feed could not be reached.");
    }
    await sleep(delay);
  }
}

async function clusters(symbol: Symbol, sweepStart?: number) {
  const url = new URL("https://marginpad.io/api/v1/clusters");
  url.searchParams.set("symbol", symbol.slice(0, -"USDT".length));
  const response = await fetchClusters(url, sweepStart ?? Date.now() + 9_000);
  const reply: { symbol?: string; stale?: boolean; updatedAt?: unknown; clusters?: unknown } | null = await response.json().catch(() => null);
  const updatedAt = typeof reply?.updatedAt === "string" ? Date.parse(reply.updatedAt) : reply?.updatedAt;
  if (reply?.stale || (reply?.symbol && reply.symbol !== symbol.slice(0, -4)) ||
      typeof updatedAt !== "number" || !Number.isSafeInteger(updatedAt) || !Array.isArray(reply?.clusters)) {
    throw new Error("MarginPad returned an invalid heatmap snapshot.");
  }
  const observedAt = Date.now();
  const deadline = sweepStart ?? observedAt;
  if ((sweepStart != null && (observedAt >= sweepStart || updatedAt >= sweepStart)) ||
      updatedAt > observedAt + 5_000 || deadline - updatedAt > intervalMs) {
    throw new Error("MarginPad heatmap needs a fresh snapshot captured before the five-minute candle started.");
  }
  const longs = new Map<number, number>();
  const shorts = new Map<number, number>();
  for (const cluster of reply.clusters) {
    const { price, side: rawSide, est_notional: intensity } = cluster ?? {};
    if (!validPrice(price) || typeof intensity !== "number" || !Number.isFinite(intensity) || intensity < 0) {
      throw new Error("MarginPad returned an invalid heatmap cluster.");
    }
    const side = typeof rawSide === "string" ? rawSide.toLowerCase() : null;
    const levels = side === "long" || side === "long_liquidated" ? longs
      : side === "short" || side === "short_liquidated" ? shorts : null;
    if (!levels) throw new Error("MarginPad returned an unknown liquidation side.");
    levels.set(price, Math.max(levels.get(price) ?? 0, intensity));
  }
  const list = (levels: Map<number, number>) => Array.from(levels, ([price, intensity]) => ({ price, intensity }));
  return { updatedAt, shorts: list(shorts), longs: list(longs) };
}

export async function liquidationProfile(symbol: Symbol, sweepStart: number): Promise<LiquidationProfile> {
  const { updatedAt, shorts } = await clusters(symbol, sweepStart);
  return { updatedAt, levels: shorts };
}

// Display only. This snapshot cannot substitute for a worker's pre-open capture.
export async function liquidationMap(symbol: Symbol) {
  const { updatedAt, longs, shorts } = await clusters(symbol);
  return { symbol, updatedAt, levels: [
    ...longs.map(level => ({ ...level, side: "Long" as const })),
    ...shorts.map(level => ({ ...level, side: "Short" as const })),
  ] };
}

export function findLiquidationSetup(profile: LiquidationProfile, previousClose: number, candle: Candle): LiquidationSetup | null {
  const nearby = profile.levels.filter(({ price }) => price > previousClose && price <= previousClose * 1.06)
    .sort((a, b) => b.intensity - a.intensity);
  const [peak, ...otherLevels] = nearby;
  if (!peak?.intensity) return null;
  if (otherLevels.length) {
    const lowerMiddle = Math.floor((otherLevels.length - 1) / 2);
    const upperMiddle = Math.floor(otherLevels.length / 2);
    const median = (otherLevels[lowerMiddle].intensity + otherLevels[upperMiddle].intensity) / 2;
    if (peak.intensity < 2 * median) return null;
  }

  const state = candle.high < peak.price ? "watching" : candle.close >= peak.price ? "breakout" : "rejected";
  return { source: "MarginPad", state, level: peak.price, intensity: peak.intensity, updatedAt: profile.updatedAt,
    referencePrice: previousClose, sweepHigh: candle.high };
}

export function belowLiquidationLevel(quote: Ticker, level: number) {
  return quote.mark < level && quote.last < level;
}

export function applyLiquidationSetup(decision: Decision, setup: LiquidationSetup | null, quote: Ticker, atr: number): Decision {
  if (!setup) return decision;
  const level = `MarginPad’s estimated short-liquidation level at ${setup.level}`;
  const hold = (reasoning: string): Decision => ({
    symbol: decision.symbol, action: "HOLD", confidence: decision.action === "HOLD" ? decision.confidence : 0,
    entry_price: quote.mark, take_profit: null, stop_loss: null, risk_reward_ratio: null, reasoning,
  });
  if (setup.state !== "rejected") {
    if (decision.action === "LONG") return decision;
    return hold(setup.state === "watching"
      ? `Waiting for price to reach ${level} and close back below it.`
      : `The five-minute candle reached ${level} and finished at or above it.`);
  }
  const rejection = `The five-minute candle swept ${level} and closed below it.`;
  if (decision.action !== "SHORT") return hold(`${rejection} Gemini returned ${decision.action}.`);
  if (!belowLiquidationLevel(quote, setup.level)) return hold(`${rejection} Price has since reclaimed the level.`);

  const entry = Math.min(quote.bid, quote.mark);
  const target = setup.referencePrice;
  const stop = setup.sweepHigh + 0.25 * atr;
  if (!(atr > 0) || !(entry > target) || !(stop > entry)) {
    return hold(`${rejection} The current quote leaves no valid bracket back to the pre-sweep price.`);
  }
  return { ...decision, entry_price: entry, take_profit: target, stop_loss: stop,
    risk_reward_ratio: (entry - target) / (stop - entry), reasoning: `${rejection} ${decision.reasoning}`.slice(0, 600) };
}
