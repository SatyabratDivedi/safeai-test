"use client";

import { useEffect, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import type { liquidationMap } from "../../lib/trading/liquidation";
import type { Symbol } from "../../lib/trading/types";
import { localTime, money } from "./format";

type Snapshot = Awaited<ReturnType<typeof liquidationMap>>;

export function useHeatmap(symbol: Symbol, enabled: boolean, low: number, high: number) {
  const [result, setResult] = useState<{ symbol: Symbol; snapshot: Snapshot | null }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      let snapshot = null;
      try {
        const response = await fetch(`/api/liquidations?symbol=${symbol}`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (response.ok) snapshot = await response.json() as Snapshot;
      } catch {
        // An unavailable feed should never hide candles or leave old bands behind.
      }
      if (controller.signal.aborted) return;
      setResult({ symbol, snapshot });
      timer = window.setTimeout(refresh, 60_000);
    }
    void refresh();
    return () => {
      controller.abort();
      setResult(undefined);
      window.clearTimeout(timer);
    };
  }, [symbol, enabled]);

  const snapshot = enabled && result?.symbol === symbol ? result.snapshot : undefined;
  const levels = snapshot?.levels.filter(l => l.intensity > 0 && l.price >= low && l.price <= high)
    .sort((a, b) => a.intensity - b.intensity) ?? [];
  return { snapshot, levels, peak: levels.at(-1) };
}

type Heatmap = ReturnType<typeof useHeatmap>;

export function HeatBands({ map, y }: { map: Heatmap; y: (price: number) => number }) {
  const { levels, peak } = map;
  if (!peak) return null;
  return <g>
    {levels.map(level => {
      const strength = Math.sqrt(level.intensity / peak.intensity);
      const height = 1.5 + 2 * strength;
      const width = 12 + strength * 88;
      return <rect key={level.side + level.price} x={100 - width} y={y(level.price) - height / 2}
        width={width} height={height} opacity={.12 + .44 * strength}
        fill={`color-mix(in oklab, var(--market-warning) ${strength ** 2 * 100}%, var(--sol-violet))`}>
        <title>{level.side} · {money(level.price)} · Est. ${money(level.intensity)}</title>
      </rect>;
    })}
  </g>;
}

export function HeatLegend({ map: { snapshot, peak } }: { map: Heatmap }) {
  return <HStack gap={2} align="center" wrap="wrap" className="chart-info" role="status">
    {snapshot ? <>
      <b>MarginPad estimates · {localTime(snapshot.updatedAt)}</b>
      {peak ? <>
        <small title="Band length and color show relative estimated notional at each price in this snapshot">Weak <i className="heat-scale" /> Strong</small>
        <small>Peak {peak.side.toLowerCase()} · {money(peak.price)}</small>
      </> : "No clusters in view"}
    </> : snapshot === null ? "MarginPad heatmap unavailable. Retrying…" : "Loading liquidation estimates…"}
  </HStack>;
}
