import { setTimeout as sleep } from "node:timers/promises";
import { intervalMs } from "./types.ts";
import type { Symbol } from "./types.ts";

type Level = { price: number; intensity: number };
function strongest(levels: Level[]) {
  return levels.reduce<Level | null>((peak, level) =>
    level.intensity > (peak?.intensity ?? 0) ? level : peak, null);
}

const validPrice = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

async function fetchClusters(url: URL, closeAt: number) {
  for (let attempt = 0; ; attempt++) {
    const remaining = closeAt - Date.now();
    if (remaining <= 0) throw new Error("MarginPad heatmap must be captured before the five-minute candle closes.");
    const response = await fetch(url, {
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(Math.min(8_000, remaining)),
    }).catch(() => null);
    if (response?.ok) return response;

    const transient = !response || [500, 502, 503, 504].includes(response.status);
    const retryAfter = response?.headers.get("retry-after");
    const delay = retryAfter ? Math.max(1_000, Number(retryAfter) * 1_000) : 1_000 * (attempt + 1);
    await response?.body?.cancel().catch(() => {});
    if (!transient || attempt >= 2 || !Number.isFinite(delay) || Date.now() + delay >= closeAt) {
      throw new Error(response ? `MarginPad heatmap request failed (HTTP ${response.status}).`
        : "MarginPad heatmap feed could not be reached.");
    }
    await sleep(delay);
  }
}

export async function liquidationMap(symbol: Symbol, closeAt?: number) {
  const url = new URL("https://marginpad.io/api/v1/clusters");
  url.searchParams.set("symbol", symbol.slice(0, -"USDT".length));
  const response = await fetchClusters(url, closeAt ?? Date.now() + 9_000);
  const reply: { symbol?: string; stale?: boolean; updatedAt?: unknown; clusters?: unknown } | null = await response.json().catch(() => null);
  const updatedAt = typeof reply?.updatedAt === "string" ? Date.parse(reply.updatedAt) : reply?.updatedAt;
  if (reply?.stale || (reply?.symbol && reply.symbol !== symbol.slice(0, -4)) ||
      typeof updatedAt !== "number" || !Number.isSafeInteger(updatedAt) || !Array.isArray(reply?.clusters)) {
    throw new Error("MarginPad returned an invalid heatmap snapshot.");
  }
  const observedAt = Date.now();
  const deadline = closeAt ?? observedAt;
  if ((closeAt != null && (observedAt >= closeAt || updatedAt >= closeAt)) ||
      updatedAt > observedAt + 5_000 || deadline - updatedAt > intervalMs) {
    throw new Error("MarginPad heatmap needs a fresh snapshot captured before the five-minute candle closes.");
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
  const longLevels = list(longs);
  const shortLevels = list(shorts);
  return {
    symbol, updatedAt,
    peaks: { long: strongest(longLevels), short: strongest(shortLevels) },
    levels: [
      ...longLevels.map(level => ({ ...level, side: "Long" as const })),
      ...shortLevels.map(level => ({ ...level, side: "Short" as const })),
    ],
  };
}
