"use client";

import { useEffect, useMemo, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import type { liquidationMap } from "../../lib/trading/liquidation";
import type { Symbol } from "../../lib/trading/types";
import { liquidationEstimate, localTime, money } from "./format";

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
  return useMemo(() => {
    const levels = snapshot?.levels.filter(l => l.intensity > 0 && l.price >= low && l.price <= high)
      .sort((a, b) => a.intensity - b.intensity) ?? [];
    return { snapshot, levels, peak: levels.at(-1) };
  }, [snapshot, low, high]);
}

export type Heatmap = ReturnType<typeof useHeatmap>;

export function HeatLegend({ map: { snapshot, peak } }: { map: Heatmap }) {
  return <HStack gap={2} align="center" wrap="wrap" className="chart-info" role="status">
    {snapshot ? <>
      <b>MarginPad estimates · {localTime(snapshot.updatedAt)}</b>
      {(["long", "short"] as const).map(side => {
        const level = snapshot.peaks[side];
        return level && <small key={side}>Peak {side} · {money(level.price)} (est. ${liquidationEstimate(level.intensity)})</small>;
      })}
      {peak ?
        <small title="Band length and color show relative estimated notional at each price in this snapshot">Weak <i className="heat-scale" /> Strong</small>
      : "No clusters in view"}
    </> : snapshot === null ? "MarginPad heatmap unavailable. Retrying…" : "Loading liquidation estimates…"}
  </HStack>;
}
