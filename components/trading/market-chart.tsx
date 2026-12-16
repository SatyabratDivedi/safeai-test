"use client";

import { useEffect, useMemo, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  ChartCandlestick,
  ChartLine,
  ChartSpline,
  Check,
  ChevronDown,
  Clock3,
  Maximize,
  Minimize,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { symbols, type Dashboard, type Environment } from "../../lib/trading/types";
import type { MarketStream } from "../../lib/trading/market-stream";
import { structure, tradeLevels } from "../../lib/trading/chart";
import { chartStudies, layers, type Layer } from "../../lib/trading/studies";
import { marketOverview } from "../../lib/trading/overview";
import { displayIntervals, type ChartInterval } from "../../lib/trading/chart-intervals";
import { useChartHistory, visibleBars } from "./chart-history";
import { TradingViewPlot } from "./tradingview-plot";
import { HeatLegend, useHeatmap } from "./heatmap";
import { duration, money, quote, signed, tone } from "./format";
import { useFeed } from "./feeds";
import { Modal } from "./controls";
import { Coin, Sparkline } from "./coin";
import type { useMarketOverview } from "./market-overview";

type MarketProps = {
  stream: MarketStream;
  symbol: string;
  select: (s: string) => void;
  environment: Environment;
  pairs: Record<string, number>;
  data: Dashboard | null;
};

export function Watchlist({
  stream,
  symbol,
  select,
  pairs,
  overview,
  now,
  environment,
  data,
}: MarketProps & {
  overview: ReturnType<typeof useMarketOverview>;
  now: number;
}) {
  const { quotes, status } = useFeed(stream);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const options = [...new Set([...symbols, ...Object.keys(pairs)])].filter((p) =>
    p.includes(query.toUpperCase().trim()),
  );
  return (
    <HStack align="center" gap={2} className="market-strip">
      <HStack align="center" gap={2} className="watch-scroll">
        {symbols.map((s) => {
          const ticker = quotes[s];
          const asset = data?.snapshot?.assets.find((a) => a.symbol === s);
          const bars = environment === "mainnet" ? overview.snapshot?.markets[s]?.candles : asset?.candles;
          const change = ticker?.price24hPcnt
            ? +ticker.price24hPcnt * 100
            : asset?.ticker
              ? asset.ticker.change24h * 100
              : null;
          return (
            <button key={s} aria-pressed={symbol === s} className="watch-pair" onClick={() => select(s)}>
              <Coin symbol={s} />
              <strong>{s.slice(0, -4)}-PERP</strong>
              <small>{quote(ticker?.lastPrice ?? asset?.ticker?.last ?? bars?.at(-1)?.close)}</small>
              <b className={tone(change)}>{signed(change, "%")}</b>
              {bars && <Sparkline candles={bars.slice(-72)} up={(change ?? 0) >= 0} />}
            </button>
          );
        })}
      </HStack>
      <button
        className="tool market-search"
        aria-label="Search markets"
        title="Search USDT perpetuals"
        onClick={() => setSearch(true)}
      >
        <Search size={16} />
      </button>
      <HStack gap={4} align="center" className="strip-status">
        <small className={status === "Live" ? "trade-positive" : "trade-warning"}>
          <i className="led" />
          Bybit {environment === "testnet" ? "Testnet" : "Public"} · {status}
        </small>
        <time>{now ? new Date(now).toISOString().slice(11, 19) : "—"} UTC</time>
      </HStack>
      {search && (
        <Modal title="USDT perpetuals" busy={false} close={() => setSearch(false)}>
          <TextInput type="search" label="Search markets" value={query} onChange={setQuery} hasAutoFocus />
          <VStack gap={1} className="pair-results">
            {options.slice(0, 80).map((s) => (
              <button
                key={s}
                aria-pressed={symbol === s}
                onClick={() => {
                  select(s);
                  setSearch(false);
                  setQuery("");
                }}
              >
                <Coin symbol={s} />
                {s}
                <small>{symbols.some((p) => p === s) ? "Configured market" : "Watch only"}</small>
              </button>
            ))}
            {!options.length && (
              <small>
                {Object.keys(pairs).length ? "No matching perpetual" : "Additional instruments unavailable"}
              </small>
            )}
            {options.length > 80 && <small>Showing the first 80 results. Type to narrow the list.</small>}
          </VStack>
        </Modal>
      )}
    </HStack>
  );
}

type ChartProps = MarketProps & {
  live: boolean;
  interval: ChartInterval;
  setInterval: (i: ChartInterval) => void;
  now: number;
  decimals: number;
};

export function MarketChart(props: ChartProps) {
  const [active, setActive] = useState<Layer[]>(["EMA 9", "EMA 21", "Trades & signals"]);
  const [bars, setBars] = useState(true);
  const [full, setFull] = useState(false);
  const [menu, setMenu] = useState(false);
  const [reset, setReset] = useState(0);
  const { symbol, interval, setInterval, stream, decimals } = props;
  const { quotes, status } = useFeed(stream);
  const ticker = quotes[symbol];
  const change = ticker?.price24hPcnt ? +ticker.price24hPcnt * 100 : null;
  const tracked = symbols.some((s) => s === symbol);
  const signal = props.data?.currentSignals.find((s) => s.symbol === symbol);
  const hasLevels = props.data?.events?.some(
    (e) => e.symbol === symbol && e.candleClose === signal?.candleClose && e.context,
  );
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (menu) setMenu(false);
        else setFull(false);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [menu]);
  return (
    <section className="panel price-chart" data-full={full} aria-label="Market chart">
      <HStack className="chart-bar" align="center" gap={3} wrap="wrap">
        <HStack align="center" gap={2} className="instrument">
          <button
            className="symbol-picker"
            onClick={() => document.querySelector<HTMLButtonElement>(".market-search")?.click()}
          >
            <Coin symbol={symbol} />
            {symbol.slice(0, -4)}-PERP
            <ChevronDown size={14} />
          </button>
          <b className={tone(change)}>{quote(ticker?.lastPrice, decimals)}</b>
          <small className={tone(change)}>{signed(change, "%")}</small>
          {!tracked && <small className="trade-warning">Watch only</small>}
          {status !== "Live" && <small className="trade-warning">{status}</small>}
        </HStack>
        <HStack className="segments intervals" align="center" gap={0.5}>
          {displayIntervals.map((i) => (
            <button key={i.label} aria-pressed={interval === i} onClick={() => setInterval(i)}>
              {i.bybit === "D" ? "1D" : i.label.toLowerCase()}
            </button>
          ))}
        </HStack>
        {tracked && props.data?.authenticated && (
          <small className="scan-label">
            <i className="led" />
            {!props.live
              ? "Worker offline"
              : !props.data.running
                ? "AI paused"
                : signal?.status === "Processing"
                  ? "AI analysing"
                  : signal?.status === "Decided"
                    ? "AI signal"
                    : signal?.status === "Skipped"
                      ? "Entry skipped"
                      : (signal?.decision?.action ?? "Awaiting hourly scan")}
          </small>
        )}
        <HStack gap={1} align="center" className="chart-tools">
          <button
            className="tool"
            aria-label={bars ? "Line chart" : "Candlesticks"}
            title="Toggle chart type"
            onClick={() => setBars(!bars)}
          >
            {bars ? <ChartCandlestick size={17} /> : <ChartLine size={17} />}
          </button>
          <button className="tool" aria-label="Indicators" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <ChartSpline size={16} />
            <small>Indicators</small>
          </button>
          <button
            className="tool"
            aria-label="Reset chart"
            title="Auto-fit and return to latest"
            onClick={() => setReset((n) => n + 1)}
          >
            <RotateCcw size={15} />
          </button>
          <button className="tool" aria-label={full ? "Exit fullscreen" : "Fullscreen"} onClick={() => setFull(!full)}>
            {full ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
          {menu && (
            <VStack className="pop-menu" gap={1} role="group" aria-label="Chart overlays">
              <HStack align="center" justify="between">
                Read-only studies
                <button className="tool" aria-label="Close indicators" onClick={() => setMenu(false)}>
                  <X size={14} />
                </button>
              </HStack>
              {layers.map((l) => (
                <button
                  key={l}
                  aria-pressed={active.includes(l)}
                  disabled={
                    (!tracked && ["Liquidation heatmap", "Trades & signals"].includes(l)) ||
                    (l === "Support & resistance" && !hasLevels)
                  }
                  onClick={() => setActive(active.includes(l) ? active.filter((v) => v !== l) : [...active, l])}
                >
                  {l === "VWAP"
                    ? "VWAP · 20 bars"
                    : l === "Support & resistance" && !hasLevels
                      ? "Awaiting support / resistance"
                      : l}
                  {active.includes(l) && <Check size={14} />}
                </button>
              ))}
              <small>Experimental overlays. Bot interval stays at 1h.</small>
            </VStack>
          )}
        </HStack>
      </HStack>
      <PriceChart
        {...props}
        key={symbol + props.environment + interval.label}
        active={active}
        bars={bars}
        reset={reset}
      />
    </section>
  );
}

function PriceChart({
  symbol,
  environment,
  stream,
  interval,
  active,
  bars,
  now,
  data: account,
  reset,
  decimals,
}: ChartProps & {
  active: Layer[];
  bars: boolean;
  reset: number;
}) {
  const { candles, failed, quotes, status: connection } = useFeed(stream);
  const ticker = quotes[symbol];
  const [cursor, setCursor] = useState<number | null>(null);
  const { data, end, setView, status, retry } = useChartHistory(symbol, environment, candles, interval);
  const latest = data.at(-1);
  const hovered = data.findIndex((c) => c.start === (cursor ?? end));
  const index = hovered < 0 ? data.length - 1 : hovered;
  const current = data[index];
  const asset = account?.snapshot?.assets.find((a) => a.symbol === symbol);
  const signal = account?.currentSignals.find((s) => s.symbol === symbol);
  const ctx = account?.events?.find(
    (e) => e.symbol === symbol && e.candleClose === signal?.candleClose && e.context,
  )?.context;
  const tracked = symbols.find((s) => s === symbol);
  const recent = useMemo(() => data.slice(-visibleBars), [data]);
  const prices = recent.flatMap((c) => [c.high, c.low]);
  const min = Math.min(...prices),
    max = Math.max(...prices);
  const pad = Math.max((max - min) * 0.14, max * 0.0005);
  const heat = !!(tracked && latest && active.includes("Liquidation heatmap"));
  const map = useHeatmap(tracked ?? "BTCUSDT", heat, min - pad, max + pad);
  const studies = useMemo(() => chartStudies(data, active), [data, active]);
  const technical = useMemo(() => (data.length >= 200 ? marketOverview(data.slice(-300)) : null), [data]);
  const plot = useMemo(() => {
    const workerBar = asset?.candles.at(-1);
    const enabled = active.includes("Trades & signals");
    const trade =
      enabled && tracked && (workerBar || latest)
        ? tradeLevels(tracked, workerBar ?? latest!, asset?.positions, workerBar ? signal : undefined)
        : null;
    const channel = ctx && active.includes("Support & resistance") ? { support: ctx.low, resistance: ctx.high } : null;
    const marks = enabled
      ? [
          ...(account?.decisions ?? [])
            .filter((e) => e.symbol === symbol && e.confirmedAt && Number(e.filledQuantity) > 0 && e.decision)
            .map((e) => ({
              at: e.confirmedAt!,
              label: e.decision!.action,
              kind: e.decision!.action === "LONG" ? ("long" as const) : ("short" as const),
            })),
          ...(account?.pnl ?? [])
            .filter((e) => e.symbol === symbol)
            .map((e) => ({
              at: Date.parse(e.closedAt),
              label: signed(e.pnl),
              kind: e.pnl >= 0 ? ("gain" as const) : ("loss" as const),
            })),
          ...(account?.events ?? [])
            .filter((e) => e.symbol === symbol && e.status === "Decided" && e.decision && e.decision.action !== "HOLD")
            .map((e) => ({ at: e.at, label: "AI " + e.decision!.action, kind: "signal" as const })),
        ]
      : [];
    return {
      data,
      studies,
      trade,
      map,
      marks,
      decimals,
      channel,
      ticker: ticker?.lastPrice ? +ticker.lastPrice : undefined,
      pivots: active.includes("Swing points") ? structure(data.slice(0, -1), visibleBars) : [],
    };
  }, [data, studies, map, decimals, active, asset, account, signal, ctx, ticker?.lastPrice, tracked, latest, symbol]);
  const stale = latest && now >= latest.start + interval.ms + 12_000;
  return (
    <>
      <HStack className="chart-legend" align="center" gap={3}>
        {current && (
          <>
            <small className={tone(current.close - current.open)}>
              O {quote(current.open, decimals)}　H {quote(current.high, decimals)}　L {quote(current.low, decimals)}　C{" "}
              {quote(current.close, decimals)}
            </small>
            <small>Vol {money(current.volume)}</small>
            {studies.map((s) => (
              <small className={"study-" + s.color} key={s.id}>
                {s.id} {quote(s.values[index - data.length + s.values.length], decimals)}
              </small>
            ))}
          </>
        )}
        {plot.trade && <b>{plot.trade.label}</b>}
        <time>
          <Clock3 size={12} />
          {stale || connection === "Stale" ? "Stale" : latest ? duration(latest.start + interval.ms - now) : "—"}
        </time>
      </HStack>
      {current && data.length >= 2 ? (
        <TradingViewPlot
          key={reset + active.join() + bars}
          symbol={symbol}
          bars={bars}
          plot={plot}
          index={index}
          count={visibleBars}
          interval={interval}
          onCursor={setCursor}
          onView={setView}
        />
      ) : (
        <VStack className="trade-chart-empty" align="center" justify="center" gap={2} role="status">
          <ChartCandlestick size={22} />
          {failed ? "Bybit candles unavailable. Retrying…" : "Loading Bybit candles…"}
        </VStack>
      )}
      {heat && <HeatLegend map={map} />}
      <HStack align="center" gap={4} className="chart-foot">
        {status === "error" && <button onClick={retry}>Retry history</button>}
        {status === "loading" && <small>Loading history…</small>}
        <small>
          Mark <b>{quote(ticker?.markPrice, decimals)}</b>
        </small>
        <small>
          24h high <b>{quote(ticker?.highPrice24h, decimals)}</b>
        </small>
        <small>
          24h low <b>{quote(ticker?.lowPrice24h, decimals)}</b>
        </small>
        <small>
          Funding <b>{ticker?.fundingRate ? (+ticker.fundingRate * 100).toFixed(4) + "%" : "—"}</b>
        </small>
        <small>
          Open interest <b>{quote(ticker?.openInterest)}</b>
        </small>
        {technical && (
          <small>
            {technical.trend} · RSI {money(technical.rsi14)} · ATR {quote(technical.atr14, decimals)} · Vol{" "}
            {money(technical.volumeRatio)}× · MACD {quote(technical.histogram, decimals)} · {technical.assessment}
          </small>
        )}
        <a href="/lightweight-charts-license.txt" target="_blank" rel="noreferrer">
          TradingView Lightweight Charts™ © 2025 TradingView, Inc.
        </a>
      </HStack>
    </>
  );
}
