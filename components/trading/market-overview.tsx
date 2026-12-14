"use client";

import { useEffect, useMemo, useState } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { proportional, Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Circle } from "lucide-react";
import type { MarketOverview, OverviewSnapshot } from "../../lib/trading/overview";
import { intervalMs, settlementMs, symbols } from "../../lib/trading/types";
import { localTime, money } from "./format";

const rows = [
  { key: "close", label: "Closing price" },
  { key: "ema9", label: "EMA 9" },
  { key: "ema21", label: "EMA 21" },
  { key: "ema200", label: "EMA 200" },
  { key: "rsi14", label: "RSI" },
  { key: "adx14", label: "ADX 14" },
  { key: "histogram", label: "MACD histogram" },
  { key: "atr14", label: "ATR" },
  { key: "volume", label: "Current volume" },
  { key: "volumeSma20", label: "Average volume" },
  { key: "volumeRatio", label: "Volume ratio" },
  { key: "trend", label: "Trend" },
  { key: "assessment", label: "Technical assessment" },
] satisfies { key: keyof MarketOverview; label: string }[];

const precise = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const ratio = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });

function cell(key: keyof MarketOverview, market?: MarketOverview) {
  if (!market) return "—";
  const value = market[key];
  if (value == null) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") {
    if (key === "assessment") return value;
    const tone = value === "Bullish" ? "trade-positive" : value === "Bearish" ? "trade-negative" : "";
    return <HStack align="center" justify="end" gap={1} className={tone}>
      <Circle size={10} fill="currentColor" aria-hidden />{value}
    </HStack>;
  }
  if (key === "volumeRatio") return ratio.format(value) + "×";
  if (key === "volume" || key === "volumeSma20" || key === "rsi14" || key === "adx14") return money(value);
  const number = market.close < 100 && key !== "close" ? precise.format(value) : money(value);
  return key === "histogram" ? number : "$" + number;
}

export function useMarketOverview() {
  const [snapshot, setSnapshot] = useState<OverviewSnapshot | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      let delay = 15_000;
      try {
        const response = await fetch("/api/market-overview", {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (!response.ok) throw new Error("Market data unavailable");
        const data: OverviewSnapshot = await response.json();
        if (controller.signal.aborted) return;
        setSnapshot(data);
        const complete = symbols.every((symbol) => data.markets[symbol]);
        setFailed(!complete);
        if (complete) delay = Math.max(5_000, data.closeAt + intervalMs + settlementMs - Date.now());
      } catch {
        if (controller.signal.aborted) return;
        setSnapshot(null);
        setFailed(true);
      }
      timer = window.setTimeout(refresh, delay);
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);

  return useMemo(() => ({ snapshot, failed }), [snapshot, failed]);
}

export function LiveMarketOverview({ snapshot, failed }: ReturnType<typeof useMarketOverview>) {
  const [selected, setSelected] = useState<typeof symbols[number]>("BTCUSDT");
  return (
    <VStack as="section" className="indicator-panel" gap={3} aria-labelledby="market-overview-heading">
      <HStack align="center" justify="between" wrap="wrap" gap={2}>
        <Heading level={2} id="market-overview-heading" className="trade-section-title">Technical indicators</Heading>
        <Text type="supporting" color="secondary">
          Bybit Mainnet · 5m {snapshot ? `· Closed ${localTime(snapshot.closeAt)} local time` : !failed && "· Loading…"}
        </Text>
      </HStack>
      <VStack gap={3} className="compact-indicators">
        <HStack gap={1} className="trade-tabs" aria-label="Indicator market">
          {symbols.map(symbol => (
            <button key={symbol} type="button" aria-pressed={selected === symbol} onClick={() => setSelected(symbol)}>
              {symbol.slice(0, 3)}
            </button>
          ))}
        </HStack>
        <dl className="trade-table-panel">
          {rows.map(({ key, label }) => (
            <HStack key={key} gap={2} justify="between" align="center">
              <dt>{label}</dt><dd>{cell(key, snapshot?.markets[selected])}</dd>
            </HStack>
          ))}
        </dl>
      </VStack>
      <section className="trade-table-panel trade-market-overview" aria-label="Five-minute indicators">
        <Table data={rows} idKey="key" density="compact" dividers="rows" hasHover columns={[
          { key: "label", header: "Indicator", width: proportional(1.25, { minWidth: 170 }) },
          ...symbols.map((symbol) => ({
            key: symbol, header: symbol, align: "end" as const, width: proportional(1, { minWidth: 144 }),
            renderCell: (row: typeof rows[number]) => cell(row.key, snapshot?.markets[symbol]),
          })),
        ]} />
      </section>
      {failed && <Text type="supporting" color="secondary" role="status">Some markets are unavailable. Retrying automatically.</Text>}
      <Text type="supporting" color="secondary">
        Trend compares the close with all three EMAs. Watch labels require a 20-bar breakout, ADX ≥ 22, matching RSI, MACD and above-average volume.
        See Current signals for Gemini’s 1h + 4h decisions.
      </Text>
    </VStack>
  );
}
