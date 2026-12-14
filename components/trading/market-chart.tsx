"use client";

import { memo, useId, useMemo, useState } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Bitcoin, ChartCandlestick, ChartLine, ChartSpline, Layers, Radio, Waypoints } from "lucide-react";
import { intervalMs, symbols } from "../../lib/trading/types";
import type { Asset, Candle, Environment, Signal, Symbol } from "../../lib/trading/types";
import type { useMarketOverview } from "./market-overview";
import { averages, currentDecision, spreadLabels, structure, tradeLevels } from "../../lib/trading/chart";
import { marketOverview } from "../../lib/trading/overview";
import { HeatBands, HeatLegend, useHeatmap } from "./heatmap";
import { localTime, money, signed } from "./format";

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

// Adapted from the Stageshow chart-scrub example. The headline follows the
// nearest close while the marker travels continuously along the line.
function PriceChart({ market: { symbol, candles, asset, signal }, failed }: { market: Market; failed: boolean }) {
  const [hours, setHours] = useState(4);
  const [bars, setBars] = useState(true);
  const [layers, setLayers] = useState({ Structure: true, EMA: true, "Liquidation heatmap": true });
  const [cursor, setCursor] = useState<number | null>(null);
  const ranges = [1, 4, 12, 24].filter(h => !candles.length || candles.length >= h * 12);
  const range = Math.min(hours, ranges.at(-1) ?? hours);
  const data = candles.slice(-range * 12);
  const last = data.length - 1;
  const index = cursor == null ? last : Math.round(cursor * last);
  const current = data[index];
  const latest = data[last];
  const lastPrice = asset?.ticker?.last ?? latest?.close;
  const price = cursor == null ? lastPrice : current?.close;
  const decision = latest && currentDecision(symbol, latest, signal);
  const trade = latest && tradeLevels(symbol, latest, asset?.positions, signal);
  const studies = layers.EMA ? averages(candles, data.length).filter(line => line.values.length) : [];
  const pivots = layers.Structure ? structure(data) : [];
  const overview = useMemo(() => candles.length >= 200 ? marketOverview(candles) : null, [candles]);
  const prior = candles.slice(-21, -1);
  const resistance = Math.max(...prior.map(c => c.high));
  const support = Math.min(...prior.map(c => c.low));
  const prices = [
    ...data.flatMap(c => [c.low, c.high]), ...studies.flatMap(line => line.values),
    lastPrice, trade?.entry, trade?.takeProfit, trade?.stopLoss,
  ].filter((p): p is number => p != null);
  const min = latest ? Math.min(...prices) : 0;
  const max = latest ? Math.max(...prices) : 1;
  const pad = Math.max((max - min) * .14, max * .0005);
  const high = max + pad;
  const extent = max - min + 2 * pad;
  const end = trade ? 82 : 96;
  const x = (i: number) => 2 + i * (end - 2) / Math.max(1, last);
  const y = (price: number) => (high - price) / extent * 180;
  const heat = layers["Liquidation heatmap"];
  const map = useHeatmap(symbol, heat && !!latest, min - pad, high);
  const tags = spreadLabels([
    { name: asset?.ticker ? "Last" : "Close", price: lastPrice, color: latest?.close >= latest?.open ? "var(--market-up)" : "var(--market-down)" },
    ...(layers.Structure && prior.length ? [
      { name: latest.close > resistance ? "Break ↑" : "High", price: resistance, color: "var(--color-accent)" },
      { name: latest.close < support ? "Break ↓" : "Low", price: support, color: "var(--color-accent)" },
    ] : []),
    ...(map.peak ? [{ name: "Peak", price: map.peak.price, color: "var(--market-warning)" }] : []),
    ...(trade ? [
      { name: "Entry", price: trade.entry, color: "var(--wave-peak)" },
      { name: "TP", price: trade.takeProfit, color: "var(--market-up)" },
      { name: "SL", price: trade.stopLoss, color: "var(--market-down)" },
    ] : []),
  ].flatMap(tag => tag.price == null ? [] : [{ ...tag, price: tag.price, y: y(tag.price) }]));
  const volume = Math.max(1, ...data.map(c => c.volume));
  const path = data.map((c, i) => `${i ? "L" : "M"}${x(i)} ${y(c.close)}`).join("");
  const point = bars ? index : (cursor ?? 1) * last;
  const left = Math.floor(point);
  const marker = current ? y(data[left].close + (data[Math.ceil(point)].close - data[left].close) * (point - left)) : 0;
  const time = (c: Candle) => localTime(c.start + (bars ? 0 : intervalMs));
  return (
    <VStack className="trade-chart-card" gap={3}>
      <HStack align="center" justify="between" gap={2} wrap="wrap">
        <HStack align="center" gap={2}>
          <Coin symbol={symbol} />
          <Heading level={2} className="trade-section-title">{symbol.slice(0, 3)}/USDT</Heading>
          <Text color="secondary" type="supporting">Perpetual</Text>
        </HStack>
        <HStack gap={2} align="center" className="chart-controls">
          <HStack gap={1} className="trade-tabs" aria-label="Chart range">
            {ranges.map(h => (
              <button type="button" key={h} aria-pressed={range === h} onClick={() => { setCursor(null); setHours(h); }}>{h}H</button>
            ))}
          </HStack>
          <HStack gap={1} className="trade-tabs" aria-label="Chart type">
            {[ChartLine, ChartCandlestick].map((Icon, i) => (
              <button type="button" key={i} aria-label={i ? "Candlesticks" : "Line chart"} aria-pressed={bars === Boolean(i)}
                onClick={() => { setCursor(null); setBars(Boolean(i)); }}><Icon size={16} /></button>
            ))}
          </HStack>
        </HStack>
      </HStack>
      <HStack gap={3} align="center" wrap="wrap" className="chart-readings">
        <output>{money(price)}</output>
        <Change value={changeSinceOpen(data, price)} />
        <small>{cursor != null && current ? time(current) : `Past ${range}h`}</small>
      </HStack>
      {current && <>
        <HStack gap={2} align="center" wrap="wrap" className="chart-layers">
          {(Object.keys(layers) as (keyof typeof layers)[]).map(name =>
            <button type="button" key={name} title={name === "Structure" ? "Swing points and the previous 20 candles’ high and low" : name} aria-pressed={layers[name]}
              onClick={() => setLayers({ ...layers, [name]: !layers[name] })}>
              {name === "Structure" ? <Waypoints size={14} /> : name === "EMA" ? <ChartSpline size={14} /> : <Layers size={14} />}
              {name}
            </button>)}
          {trade && <b>{trade.label}</b>}
        </HStack>
        {studies.length > 0 && <HStack wrap="wrap" gap={3} className="chart-info">
          {studies.map(({ period, values, color }) => <small key={period} style={{ color }}>
            EMA {period} · {money(values[index - (data.length - values.length)])}
          </small>)}
        </HStack>}
      </>}
      {current ? <figure className="trade-chart">
        {bars && <figcaption>O {money(current.open)} · H {money(current.high)} · L {money(current.low)} · C {money(current.close)}</figcaption>}
        <section className="plot" role="slider" tabIndex={0} aria-label={`${symbol} 5-minute ${bars ? "candlestick" : "line"} chart`}
          aria-valuemin={0} aria-valuemax={last} aria-valuenow={index} aria-valuetext={`${time(current)} · ${money(current.close)}`}
          onKeyDown={event => {
            if (event.key === "Escape") setCursor(null);
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? 0 : event.key === "End" ? last : index + (event.key === "ArrowLeft" ? -1 : 1);
            setCursor(Math.max(0, Math.min(1, next / Math.max(1, last))));
          }}
          onPointerMove={event => {
            const box = event.currentTarget.getBoundingClientRect();
            setCursor(Math.max(0, Math.min(1, ((event.clientX - box.left) / box.width * 100 - 2) / (end - 2))));
          }} onPointerLeave={() => setCursor(null)} onBlur={() => setCursor(null)}>
          {[0,1,2,3,4].map(i => <small className="axis-price" key={i} style={{ top: i * 20 + "%", visibility: tags.some(t => Math.abs(t.tag - i * 45) < 15) ? "hidden" : "visible" }}>{money(high - extent * i / 4)}</small>)}
          <svg viewBox="0 0 100 225" preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id="chart-fill" x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".38" /><stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            </defs>
            {Array.from({ length: 5 }, (_, i) => <line key={i} x1={x(i * last / 4)} x2={x(i * last / 4)} y2="225"
              stroke="var(--color-border)" opacity=".55" vectorEffect="non-scaling-stroke" />)}
            <HeatBands map={map} y={y} />
            {layers.Structure && prior.length > 0 && <rect x={x(Math.max(0, last - prior.length))} width={100 - x(Math.max(0, last - prior.length))}
              y={y(resistance)} height={y(support) - y(resistance)} fill="var(--color-accent)" opacity=".065" />}
            {trade && [trade.takeProfit, trade.stopLoss].map((level, i) => level != null && (
              <rect key={i} x={end} width={100 - end} y={y(Math.max(level, trade.entry))}
                height={Math.abs(y(level) - y(trade.entry))} fill={i ? "var(--market-down)" : "var(--market-up)"}
                fillOpacity=".16" stroke={i ? "var(--market-down)" : "var(--market-up)"}
                strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
            ))}
            {tags.map(tag => <path key={tag.name} d={`M0 ${tag.y}H98L100 ${tag.tag}`} fill="none"
              stroke={tag.color} strokeDasharray="4 4" opacity=".8" vectorEffect="non-scaling-stroke" />)}
            {studies.map(({ period, values, color }) => <polyline key={period} fill="none" stroke={color}
              points={values.map((value, i) => `${x(data.length - values.length + i)},${y(value)}`).join(" ")}
              opacity=".85" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />)}
            {!bars && <>
              <path fill="url(#chart-fill)" d={path + `L${end} 180H2Z`} />
              <path stroke="currentColor" strokeLinejoin="round" strokeWidth="2.3" fill="none" vectorEffect="non-scaling-stroke" d={path} />
            </>}
            {data.map((c, i) => {
              const w = (end - 2) * .68 / data.length;
              const h = c.volume / volume * 35;
              return <g key={c.start} className={bars ? c.close >= c.open ? "trade-positive" : "trade-negative" : ""} fill="currentColor">
                {bars && <>
                  <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke="currentColor" vectorEffect="non-scaling-stroke" />
                  <rect x={x(i) - w / 2} width={w} y={Math.min(y(c.open), y(c.close))} height={Math.max(1, Math.abs(y(c.open) - y(c.close)))} />
                </>}
                <rect x={x(i) - w / 2} y={225 - h} width={w} height={h} opacity=".32" />
              </g>;
            })}
            {pivots.length > 1 && <polyline points={pivots.map(p => `${x(p.index)},${y(p.price)}`).join(" ")}
              fill="none" stroke="var(--wave-peak)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />}
          </svg>
          {pivots.map(p => <b key={p.index} className="chart-pivot" data-high={p.high}
            style={{ left: x(p.index) + "%", top: y(p.price) / 2.25 + "%" }}>{p.high ? "H" : "L"}</b>)}
          {tags.map(tag => <b key={tag.name} className="chart-tag"
            style={{ top: tag.tag / 2.25 + "%", background: tag.color }}>{tag.name} {money(tag.price)}</b>)}
          {cursor != null && <i className="plot-hair" style={{ left: x(point) + "%" }} />}
          {(!bars || cursor != null) && <i className="plot-dot" style={{ left: x(point) + "%", top: marker / 225 * 100 + "%" }} />}
        </section>
        <HStack justify="between" className="axis-time">
          {[0,1,2,3,4].map(i => <small key={i} style={{ left: x(i * last / 4) + "%" }}>{time(data[Math.round(i * last / 4)])}</small>)}
        </HStack>
        {heat && <HeatLegend map={map} />}
        {overview && <HStack className="chart-info chart-summary" align="center" wrap="wrap" gap={3}>
          <b>Technical · 5m · {overview.trend} · {overview.assessment}</b>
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
          <summary>Gemini · {decision.action} · {decision.confidence}% confidence · {signal?.status}</summary>
          {decision.reasoning}
        </details>}
      </figure> : <VStack className="trade-chart-empty" align="center" justify="center" gap={2}>
        <ChartCandlestick size={26} aria-hidden />
        <Text color="secondary">{failed ? "Bybit prices unavailable. Retrying…" : "Loading 5-minute candles…"}</Text>
      </VStack>}
    </VStack>
  );
}

export const MarketChart = memo(function MarketChart({ assets, signals, overview, environment }: {
  assets?: Asset[]; signals?: Signal[]; overview: ReturnType<typeof useMarketOverview>; environment: Environment;
}) {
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
    <section id="markets" className="trade-overview" aria-label="Markets">
      <PriceChart key={source} market={market} failed={assets ? !latest : failed} />
      <VStack className="watchlist" gap={3}>
        <HStack justify="between" align="center">
          <Heading level={2} className="trade-section-title">Watchlist</Heading>
          <Text color="secondary" type="supporting">24h change</Text>
        </HStack>
        <VStack gap={2} className="watch-rows">
          {markets.map(item => <WatchRow market={item} key={item.symbol} active={item.symbol === selected} select={() => setSelected(item.symbol)} />)}
        </VStack>
        <HStack align="center" gap={2} className="feed" wrap="wrap">
          <Radio size={16} aria-hidden /> Bybit {source} · 5m
          <small>{latest ? `Closed ${localTime(latest.start + intervalMs)}` : failed || assets ? "Unavailable" : "Loading…"}</small>
        </HStack>
      </VStack>
    </section>
  );
});
