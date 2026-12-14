"use client";

import { memo, useId, useMemo, useState } from "react";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Bitcoin, ChartCandlestick, ChartLine, ChartSpline, Layers, Radio, Waypoints } from "lucide-react";
import { intervalMs, symbols } from "../../lib/trading/types";
import type { Asset, Candle, Environment, Signal, Symbol } from "../../lib/trading/types";
import type { useMarketOverview } from "./market-overview";
import { averages, currentDecision, structure, tradeLevels } from "../../lib/trading/chart";
import { historySize } from "../../lib/trading/analysis";
import { marketOverview } from "../../lib/trading/overview";
import { chartCandles, chartIntervals, type ChartInterval } from "../../lib/trading/chart-intervals";
import { useChartHistory, visibleBars } from "./chart-history";
import { TradingViewPlot } from "./tradingview-plot";
import { HeatLegend, useHeatmap } from "./heatmap";
import { localTime, money, signed } from "./format";
import { TradeSetupCard } from "./trade-setup-card";

const names = { BTCUSDT: "Bitcoin", ETHUSDT: "Ethereum", SOLUSDT: "Solana" };

function Coin({ symbol }: { symbol: Symbol }) {
  const gradient = useId();
  if (symbol === "BTCUSDT") return <Bitcoin aria-hidden className="coin bitcoin" strokeWidth={2.6} />;
  return (
    <svg className="coin" viewBox="0 0 36 36" aria-hidden>
      {symbol === "ETHUSDT" ? <>
        <circle cx="18" cy="18" r="18" fill="var(--asset-eth)" />
        <path fill="currentColor" d="M18 4 10 18l8 4.6V4zm0 20-8-4.5L18 32z"/>
        <path fill="currentColor" opacity=".65" d="m18 4 8 14-8 4.6V4zm0 20 8-4.5L18 32z"/>
        <path fill="var(--coin-base)" opacity=".16" d="m10 18 8-3.5 8 3.5-8 4.6z"/>
      </> : <>
        <defs>
          <linearGradient id={gradient} x1="1" y1="0" x2="0" y2="1">
            <stop stopColor="var(--asset-sol)" /><stop offset="1" stopColor="var(--sol-violet)" />
          </linearGradient>
        </defs>
        <circle cx="18" cy="18" r="18" fill="var(--coin-base)" />
        <path fill={`url(#${gradient})`} d="M11 9h18l-4 4H7zm-4 7h18l4 4H11zm4 7h18l-4 4H7z" />
      </>}
    </svg>
  );
}

function Change({ value }: { value?: number }) {
  return <strong className={value == null ? "" : value >= 0 ? "trade-positive" : "trade-negative"}>
    {signed(value, "%")}
  </strong>;
}

function Sparkline({ candles, up }: { candles: Candle[]; up: boolean }) {
  if (!candles.length) return null;
  const values = candles.map(c => c.close);
  const min = Math.min(...values);
  const range = Math.max(...values) - min || 1;
  const points = values.map((value, i) => `${i},${32 - (value - min) / range * 28}`).join(" ");
  return (
    <svg className={up ? "trade-positive" : "trade-negative"} viewBox={`0 0 ${values.length - 1} 36`}
      preserveAspectRatio="none" aria-hidden>
      <polyline points={points} stroke="currentColor" fill="none" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function changeSinceOpen(candles: Candle[], latest?: number) {
  const close = latest ?? candles.at(-1)?.close;
  return close != null && candles.length ? (close / candles[0].open - 1) * 100 : undefined;
}

type Market = { symbol: Symbol; asset?: Asset; signal?: Signal; candles: Candle[] };

function WatchRow({ market: { symbol, candles, asset }, active, select }: {
  market: Market; active: boolean; select: () => void;
}) {
  const ticker = asset?.ticker;
  const change = ticker ? ticker.change24h * 100 : candles.length >= 288 ? changeSinceOpen(candles.slice(-288)) : undefined;
  return (
    <VStack gap={1}>
      <button type="button" className="watch-row" aria-pressed={active} onClick={select}>
        <Coin symbol={symbol} />
        <VStack gap={1} align="start">
          <b>{symbol.slice(0, 3)}<small>/USDT</small></b>
          <small>{names[symbol]}</small>
        </VStack>
        <Sparkline candles={candles.slice(-288).filter((_, i, series) => i % Math.ceil(series.length / 70) === 0 || i === series.length - 1)}
          up={(change ?? 0) >= 0} />
        <VStack gap={1} align="end">
          <b>{money(ticker?.last ?? candles.at(-1)?.close)}</b>
          <Change value={change} />
        </VStack>
      </button>
      {asset && <HStack gap={2} wrap="wrap" className="trade-position">
        <small>Mark {money(ticker?.mark)}</small>
        {asset.positions?.length ? asset.positions.map(position => (
          <small key={position.side}>{position.side} · PnL {signed(position.unrealizedPnl, " USDT")} · TP {money(position.takeProfit)} · SL {money(position.stopLoss)}</small>
        )) : <small>{asset.positions ? "No open position" : "Position unavailable"}</small>}
      </HStack>}
    </VStack>
  );
}

function useChartPreferences() {
  const [selection, setSelection] = useState<ChartInterval>(chartIntervals[2]);
  const [bars, setCandlesticks] = useState(true);
  const [layers, setLayers] = useState({ Structure: true, EMA: true, "Liquidation heatmap": true });
  return { selection, setSelection, bars, setCandlesticks, layers, setLayers };
}

function PriceChart({ market: { symbol, candles, asset, signal }, failed, environment, preferences, onTakeTradeAction }: {
  preferences: ReturnType<typeof useChartPreferences>;
  market: Market; failed: boolean; environment: Environment;
  onTakeTradeAction?: (symbol: Symbol) => Promise<void> | void;
}) {
  const [reset, setReset] = useState(0);
  const { selection, setSelection, bars, setCandlesticks, layers, setLayers } = preferences;
  const [cursor, setCursor] = useState<number | null>(null);
  const live = useMemo(() => chartCandles(candles, selection.ms), [candles, selection]);
  const { data, end, setView, status, retry } = useChartHistory(symbol, environment, live, selection);
  const recent = useMemo(() => data.slice(-visibleBars), [data]);
  const label = selection.label.toLowerCase();
  function showLatest(interval: ChartInterval) {
    setCursor(null);
    setSelection(interval);
    setReset(n => n + 1);
  }
  const last = data.length - 1;
  const hovered = data.findIndex(c => c.start === (cursor ?? end));
  const index = hovered < 0 ? last : hovered;
  const current = data[index];
  const latest = data[last];
  const ticker = asset?.ticker?.last;
  const lastPrice = ticker ?? latest?.close;
  const price = hovered < 0 ? lastPrice : current?.close;
  const workerBar = candles.at(-1);
  const decision = workerBar && currentDecision(symbol, workerBar, signal);
  const trade = useMemo(() => workerBar && tradeLevels(symbol, workerBar, asset?.positions, signal),
    [symbol, workerBar, asset?.positions, signal]);
  const technical = useMemo(() => selection.ms === intervalMs ? candles : data.slice(-historySize),
    [selection, candles, data]);
  const studies = useMemo(() => layers.EMA ? averages(data, data.length, technical.length).filter(line => line.values.length) : [],
    [data, technical.length, layers.EMA]);
  const pivots = useMemo(() => layers.Structure ? structure(data, visibleBars) : [], [data, layers.Structure]);
  const overview = useMemo(() => technical.length >= 200 ? marketOverview(technical) : null, [technical]);
  const channel = useMemo(() => {
    const prior = data.slice(-21, -1);
    if (!layers.Structure || prior.length < 20) return null;
    return { resistance: Math.max(...prior.map(c => c.high)), support: Math.min(...prior.map(c => c.low)) };
  }, [data, layers.Structure]);
  const prices = [
    ...recent.flatMap(c => [c.low, c.high]),
    lastPrice, trade?.entry, trade?.takeProfit, trade?.stopLoss,
  ].filter((p): p is number => p != null);
  const min = latest ? Math.min(...prices) : 0;
  const max = latest ? Math.max(...prices) : 1;
  const pad = Math.max((max - min) * .14, max * .0005);
  const heat = layers["Liquidation heatmap"];
  const map = useHeatmap(symbol, heat && !!latest, min - pad, max + pad);
  const plot = useMemo(() => ({ data, studies, pivots, channel, trade, map, ticker }),
    [data, studies, pivots, channel, trade, map, ticker]);
  const loadingHistory = data.length < visibleBars && status !== "error";
  const readingTime = current && new Date(current.start).toLocaleString([], {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  return (
    <VStack className="trade-chart-card" gap={3}>
      <HStack align="center" justify="between" gap={2} wrap="wrap">
        <HStack align="center" gap={2}>
          <Coin symbol={symbol} />
          <Heading level={2} className="trade-section-title">{symbol.slice(0, 3)}/USDT</Heading>
          <Text color="secondary" type="supporting">Perpetual · {label}</Text>
        </HStack>
        <HStack gap={2} align="center" wrap="wrap" className="chart-controls">
          <HStack gap={1} className="trade-tabs" aria-label="Candle interval">
            {chartIntervals.map(r => (
              <button type="button" key={r.label} aria-pressed={selection === r}
                title={`${r.label.toLowerCase()} per candle`}
                onClick={() => showLatest(r)}>{r.label}</button>
            ))}
          </HStack>
          <HStack gap={1} className="trade-tabs" aria-label="Chart type">
            {[ChartLine, ChartCandlestick].map((Icon, i) => (
              <button type="button" key={i} aria-label={i ? "Candlesticks" : "Line chart"} aria-pressed={bars === Boolean(i)}
                onClick={() => { setCursor(null); setCandlesticks(Boolean(i)); }}><Icon size={16} /></button>
            ))}
          </HStack>
        </HStack>
      </HStack>
      <HStack align="center" justify="between" gap={2} wrap="wrap">
        <HStack gap={3} align="center" wrap="wrap" className="chart-readings">
          <output>{money(price)}</output>
          <Change value={changeSinceOpen(current ? [current] : [], price)} />
          <small>{hovered >= 0 ? readingTime : `${label} candle`}</small>
        </HStack>
        {current && <HStack gap={2} align="center" wrap="wrap" className="chart-layers">
          {trade && <b>{trade.label}</b>}
          {(Object.keys(layers) as (keyof typeof layers)[]).map(name =>
            <button type="button" key={name} title={name === "Structure" ? "Swing points and the previous 20 candles’ high and low" : name} aria-pressed={layers[name]}
              onClick={() => setLayers({ ...layers, [name]: !layers[name] })}>
              {name === "Structure" ? <Waypoints size={14} /> : name === "EMA" ? <ChartSpline size={14} /> : <Layers size={14} />}
              {name}
            </button>)}
        </HStack>}
      </HStack>
      {current && !loadingHistory ? <figure className="trade-chart">
        <HStack as="figcaption" justify="between" align="center" wrap="wrap" gap={2} className="chart-info">
          <HStack align="center" wrap="wrap" gap={3}>
            {bars && <small>O {money(current.open)} · H {money(current.high)} · L {money(current.low)} · C {money(current.close)}</small>}
            <small>Volume {money(current.volume)} {symbol.slice(0, 3)}</small>
            {studies.map(({ period, values, color }) => <small key={period} style={{ color }}>
              EMA {period} · {money(values[index - (data.length - values.length)])}
            </small>)}
          </HStack>
          {end == null && channel && <small>
            20-bar high {money(channel.resistance)}{latest.close > channel.resistance && " (Break ↑)"}
            {" · "}Low {money(channel.support)}{latest.close < channel.support && " (Break ↓)"}
          </small>}
        </HStack>
        <TradingViewPlot key={`${symbol}-${bars}-${reset}`} symbol={symbol} bars={bars} plot={plot}
          index={index} count={visibleBars} interval={selection} onCursor={setCursor} onView={setView} />
        <HStack align="center" wrap="wrap" gap={2} className="chart-footer">
          <HStack className="chart-layers" gap={2} align="center" wrap="wrap">
            <button type="button" onClick={() => showLatest(selection)}>Latest</button>
            {status === "error" ? <button type="button" onClick={retry}>Retry older candles</button>
              : <small role="status">{status === "loading" ? "Loading older candles…" : "Drag or scroll for history"}</small>}
          </HStack>
          {end == null && heat && <HeatLegend map={map} />}
          <small className="chart-info chart-credit">
            <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView Lightweight Charts™</a>
            {" · "}<a href="/lightweight-charts-license.txt" target="_blank" rel="noreferrer">Copyright (с) 2025 TradingView, Inc.</a>
          </small>
        </HStack>
        {overview && <HStack className="chart-info chart-summary" align="center" wrap="wrap" gap={3}>
          <b>Technical · {label} · {overview.trend} · {overview.assessment}</b>
          <small>RSI 14 · {money(overview.rsi14)}</small>
          <small>MACD hist · {Number(overview.histogram.toPrecision(4))}</small>
          <small>ATR 14 · {Number(overview.atr14.toPrecision(4))}</small>
          <small>Vol / SMA 20 · {money(overview.volumeRatio)}×</small>
          {asset?.ticker && <>
            <small>Mark · {money(asset.ticker.mark)}</small>
            <small>Funding · {(asset.ticker.fundingRate * 100).toFixed(4)}%</small>
            <small>Open interest · {money(asset.ticker.openInterest)}</small>
          </>}
        </HStack>}
        {decision && <details className="chart-info chart-summary">
          <summary>Gemini · 5m · {decision.action} · {decision.confidence}% confidence · {signal?.status}</summary>
          {decision.reasoning}
        </details>}
        <TradeSetupCard
          decision={decision ?? signal?.decision}
          symbol={symbol}
          candles={candles}
          liquidationReference={map.snapshot?.peaks ? { peaks: map.snapshot.peaks } : undefined}
          onTakeTradeAction={onTakeTradeAction}
        />
      </figure> : <VStack className="trade-chart-empty" align="center" justify="center" gap={2}>
        <ChartCandlestick size={26} aria-hidden />
        <Text color="secondary">{failed ? "Bybit prices unavailable. Retrying…" : `Loading ${label} candles…`}</Text>
      </VStack>}
    </VStack>
  );
}

export const MarketChart = memo(function MarketChart({ assets, signals, overview, environment, onTakeTradeAction }: {
  assets?: Asset[]; signals?: Signal[]; overview: ReturnType<typeof useMarketOverview>; environment: Environment;
  onTakeTradeAction?: (symbol: Symbol) => Promise<void> | void;
}) {
  const preferences = useChartPreferences();
  const [selected, setSelected] = useState<Symbol>("BTCUSDT");
  const { snapshot, failed } = overview;
  const markets = symbols.map(symbol => {
    const asset = assets?.find(item => item.symbol === symbol);
    const screen = snapshot?.markets[symbol];
    const history = assets ? asset?.candles ?? [] : screen ? [...(screen.warmup ?? []), ...screen.candles] : [];
    const signal = assets || environment === "mainnet" ? signals?.find(item => item.symbol === symbol) : undefined;
    return { symbol, asset, signal, candles: history };
  });
  const market = markets.find(m => m.symbol === selected)!;
  const latest = market.candles.at(-1);
  const source = assets && environment === "testnet" ? "Testnet" : "Mainnet";
  return (
    <VStack as="section" id="markets" gap={5} aria-label="Markets">
      <VStack className="watchlist" gap={3}>
        <HStack justify="between" align="center">
          <Heading level={2} className="trade-section-title">Watchlist</Heading>
          <Text color="secondary" type="supporting">24h change</Text>
        </HStack>
        <Grid columns={{ minWidth: 300, max: 3 }} columnGap={8} rowGap={2}>
          {markets.map(item => <WatchRow market={item} key={item.symbol} active={item.symbol === selected} select={() => setSelected(item.symbol)} />)}
        </Grid>
        <HStack align="center" gap={2} className="feed" wrap="wrap">
          <Radio size={16} aria-hidden /> Bybit {source} · 5m
          <small>{latest ? `Closed ${localTime(latest.start + intervalMs)}` : failed || assets ? "Unavailable" : "Loading…"}</small>
        </HStack>
      </VStack>
      <PriceChart key={`${source}-${selected}-${preferences.selection.label}`} preferences={preferences} environment={assets ? environment : "mainnet"}
        market={market} failed={assets ? !latest : failed} onTakeTradeAction={onTakeTradeAction} />
    </VStack>
  );
});
