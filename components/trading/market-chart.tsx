"use client";

import { useState } from "react";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ChartCandlestick } from "lucide-react";
import { symbols } from "../../lib/trading/types";
import type { Asset, Symbol } from "../../lib/trading/types";
import { localTime, money } from "./format";

const width = 760;
const priceBottom = 186;
const plotEnd = 674;
const volumeEnd = 239;

export function MarketChart({ assets }: { assets: Asset[] }) {
  const [selected, setSelected] = useState<Symbol>("BTCUSDT");
  const [hover, setHover] = useState<number | null>(null);
  const asset = assets.find((item) => item.symbol === selected);
  const candles = asset?.candles ?? [];
  const active = candles[hover ?? -1] ?? candles.at(-1);
  const min = Math.min(...candles.map(({ low }) => low));
  const max = Math.max(...candles.map(({ high }) => high));
  const pad = (max - min || max * 0.002) * 0.08;
  const ceiling = max + pad;
  const range = max - min + pad * 2;
  const maxVolume = Math.max(1, ...candles.map(({ volume }) => volume));
  const step = plotEnd / (candles.length || 1);
  const x = (index: number) => (index + 0.5) * step;
  const y = (price: number) => 12 + (ceiling - price) / range * (priceBottom - 12);
  const labelIndices = [...new Set([0, Math.floor(candles.length / 3), Math.floor(candles.length * 2 / 3), candles.length - 1])];

  return (
    <Card padding={5} className="trade-chart-card">
      <VStack gap={3}>
        <HStack gap={3} justify="between" align="start" wrap="wrap">
          <VStack gap={1}>
            <Heading level={2} className="trade-section-title">Market chart</Heading>
            <Text color="secondary" type="supporting">{selected} · 5-minute candles</Text>
          </VStack>
          <HStack gap={1} className="trade-tabs" aria-label="Chart market">
            {symbols.map((symbol) => (
              <button type="button" key={symbol} aria-pressed={selected === symbol}
                onClick={() => { setSelected(symbol); setHover(null); }}>{symbol.replace("USDT", "")}</button>
            ))}
          </HStack>
        </HStack>
        <figure className="trade-chart">
          {active ? (
            <>
              <figcaption className="trade-chart-values">
                <Text color="secondary">{localTime(active.start)}</Text>
                <Text>O {money(active.open)}</Text><Text>H {money(active.high)}</Text>
                <Text>L {money(active.low)}</Text><Text>C {money(active.close)}</Text>
              </figcaption>
              <svg viewBox={`0 0 ${width} 266`} role="img" aria-label={`${selected} candlestick and volume chart`}
                onPointerMove={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  const chartX = (event.clientX - box.left) * width / box.width;
                  setHover(chartX < plotEnd ? Math.min(candles.length - 1, Math.max(0, Math.floor(chartX / step))) : null);
                }} onPointerLeave={() => setHover(null)}>
                {[0, 1, 2, 3, 4].map((index) => {
                  const value = ceiling - range * index / 4;
                  return <g key={index}>
                    <line x1="0" x2={plotEnd} y1={y(value)} y2={y(value)} className="trade-gridline" />
                    <text x={width - 1} y={y(value) + 4} textAnchor="end">{money(value)}</text>
                  </g>;
                })}
                {candles.map((candle, index) => {
                  const cls = candle.close >= candle.open ? "trade-candle-up" : "trade-candle-down";
                  const center = x(index);
                  const volume = candle.volume / maxVolume * 42;
                  return <g key={candle.start} className={cls}>
                    <line x1={center} x2={center} y1={y(candle.high)} y2={y(candle.low)} />
                    <rect x={center - step * 0.29} width={step * 0.58} y={Math.min(y(candle.close), y(candle.open))}
                      height={Math.max(1, Math.abs(y(candle.close) - y(candle.open)))} />
                    <rect x={center - step * 0.29} width={step * 0.58} y={volumeEnd - volume} height={volume} opacity=".34" />
                  </g>;
                })}
                {hover !== null && <line x1={x(hover)} x2={x(hover)} y1="12" y2={volumeEnd} className="trade-crosshair" />}
                {labelIndices.map((index) => <text key={index} x={x(index)} y="260"
                  textAnchor={index === 0 ? "start" : index === candles.length - 1 ? "end" : "middle"}>
                  {localTime(candles[index].start)}
                </text>)}
              </svg>
            </>
          ) : (
            <VStack className="trade-chart-empty" align="center" justify="center" gap={2}>
              <ChartCandlestick size={24} aria-hidden />
              <Text color="secondary">Waiting for closed candles from Bybit</Text>
            </VStack>
          )}
        </figure>
      </VStack>
    </Card>
  );
}
