"use client";

import { memo, useId, useState } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Bitcoin, ChartCandlestick, ChartLine, Radio } from "lucide-react";
import { intervalMs, symbols } from "../../lib/trading/types";
import type { Asset, Candle, Environment, Symbol } from "../../lib/trading/types";
import type { useMarketOverview } from "./market-overview";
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

type Market = { symbol: Symbol; asset?: Asset; candles: Candle[] };

function WatchRow({ market: { symbol, candles, asset }, active, select }: {
  market: Market; active: boolean; select: () => void;
}) {
  const ticker = asset?.ticker;
  const change = ticker ? ticker.change24h * 100 : candles.length === 288 ? changeSinceOpen(candles) : undefined;
  return (
    <VStack gap={1}>
      <button type="button" className="watch-row" aria-pressed={active} onClick={select}>
        <Coin symbol={symbol} />
        <VStack gap={1} align="start">
          <b>{symbol.slice(0, 3)}<small>/USDT</small></b>
          <small>{names[symbol]}</small>
        </VStack>
        <Sparkline candles={candles.filter((_, i) => i % Math.ceil(candles.length / 70) === 0 || i === candles.length - 1)}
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
function PriceChart({ market: { symbol, candles, asset }, failed }: { market: Market; failed: boolean }) {
  const [hours, setHours] = useState(4);
  const [bars, setBars] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const ranges = [1, 4, 12, 24].filter(h => !candles.length || candles.length >= h * 12);
  const range = Math.min(hours, ranges.at(-1) ?? hours);
  const data = candles.slice(-range * 12);
  const last = data.length - 1;
  const index = cursor == null ? last : Math.round(cursor * last);
  const current = data[index];
  const price = cursor == null ? asset?.ticker?.last ?? current?.close : current?.close;
  const min = Math.min(...data.map(c => bars ? c.low : c.close));
  const max = Math.max(...data.map(c => bars ? c.high : c.close));
  const pad = (max - min || max * .001) * .1;
  const high = max + pad;
  const extent = max - min + 2 * pad;
  const x = (i: number) => 1 + i * 98 / last;
  const y = (price: number) => (high - price) / extent * 180;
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
      {current ? <figure className="trade-chart">
        {bars && <figcaption>O {money(current.open)} · H {money(current.high)} · L {money(current.low)} · C {money(current.close)}</figcaption>}
        <section className="plot" role="slider" tabIndex={0} aria-label={`${symbol} 5-minute ${bars ? "candlestick" : "line"} chart`}
          aria-valuemin={0} aria-valuemax={last} aria-valuenow={index} aria-valuetext={`${time(current)} · ${money(current.close)}`}
          onKeyDown={event => {
            if (event.key === "Escape") setCursor(null);
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? 0 : event.key === "End" ? last : index + (event.key === "ArrowLeft" ? -1 : 1);
            setCursor(Math.max(0, Math.min(1, next / last)));
          }}
          onPointerMove={event => {
            const box = event.currentTarget.getBoundingClientRect();
            setCursor(Math.max(0, Math.min(1, ((event.clientX - box.left) / box.width - .01) / .98)));
          }} onPointerLeave={() => setCursor(null)} onBlur={() => setCursor(null)}>
          {[0,1,2,3,4].map(i => <small className="axis-price" key={i} style={{ top: i * 20 + "%" }}>{money(high - extent * i / 4)}</small>)}
          <svg viewBox="0 0 100 225" preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id="chart-fill" x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".38" /><stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            </defs>
            {!bars && <>
              <path fill="url(#chart-fill)" d={path + "L99 215H1Z"} />
              <path stroke="currentColor" strokeLinejoin="round" strokeWidth="2.3" fill="none" vectorEffect="non-scaling-stroke" d={path} />
            </>}
            {data.map((c, i) => {
              const w = 66 / data.length;
              const h = c.volume / volume * 35;
              return <g key={c.start} className={bars ? c.close >= c.open ? "trade-positive" : "trade-negative" : ""} fill="currentColor">
                {bars && <>
                  <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke="currentColor" vectorEffect="non-scaling-stroke" />
                  <rect x={x(i) - w / 2} width={w} y={Math.min(y(c.open), y(c.close))} height={Math.max(1, Math.abs(y(c.open) - y(c.close)))} />
                </>}
                <rect x={x(i) - w / 2} y={225 - h} width={w} height={h} opacity=".32" />
              </g>;
            })}
          </svg>
          {cursor != null && <i className="plot-hair" style={{ left: x(point) + "%" }} />}
          {(!bars || cursor != null) && <i className="plot-dot" style={{ left: x(point) + "%", top: marker / 225 * 100 + "%" }} />}
        </section>
        <HStack justify="between" className="axis-time">
          {[0,1,2,3,4].map(i => <small key={i}>{time(data[Math.round(i * last / 4)])}</small>)}
        </HStack>
      </figure> : <VStack className="trade-chart-empty" align="center" justify="center" gap={2}>
        <ChartCandlestick size={26} aria-hidden />
        <Text color="secondary">{failed ? "Bybit prices unavailable. Retrying…" : "Loading 5-minute candles…"}</Text>
      </VStack>}
    </VStack>
  );
}

export const MarketChart = memo(function MarketChart({ assets, overview, environment }: {
  assets?: Asset[]; overview: ReturnType<typeof useMarketOverview>; environment: Environment;
}) {
  const [selected, setSelected] = useState<Symbol>("BTCUSDT");
  const { snapshot, failed } = overview;
  const markets = symbols.map(symbol => {
    const asset = assets?.find(item => item.symbol === symbol);
    return { symbol, asset, candles: assets ? asset?.candles ?? [] : snapshot?.markets[symbol]?.candles ?? [] };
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
