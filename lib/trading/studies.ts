import { ema } from "./indicators.ts";
import type { Candle } from "./types.ts";

export const layers = [
  "EMA 9",
  "EMA 21",
  "EMA 50",
  "EMA 200",
  "VWAP",
  "RSI",
  "MACD",
  "Bollinger Bands",
  "Support & resistance",
  "Swing points",
  "Liquidation heatmap",
  "Trades & signals",
] as const;
export type Layer = (typeof layers)[number];
export type Study = {
  id: string;
  values: number[];
  color: "warning" | "accent" | "violet" | "peak" | "level" | "up";
  pane: number;
};

export function chartStudies(bars: Candle[], active: Layer[]) {
  const closes = bars.map((c) => c.close);
  const studies: Study[] = [];
  function add(id: string, values: number[], color: Study["color"], pane = 0) {
    studies.push({ id, values, color, pane });
  }
  for (const [period, color] of [
    [9, "accent"],
    [21, "warning"],
    [50, "violet"],
    [200, "peak"],
  ] as const) {
    const id = `EMA ${period}` as Layer;
    if (active.includes(id) && closes.length >= period) add(id, ema(closes, period), color);
  }
  if (active.includes("VWAP")) {
    // Rolling 20-bar VWAP using the typical price of each candle.
    const values = bars.slice(19).map((_, i) => {
      const group = bars.slice(i, i + 20);
      const volume = group.reduce((sum, c) => sum + c.volume, 0);
      return group.reduce((sum, c) => sum + ((c.high + c.low + c.close) / 3) * c.volume, 0) / volume;
    });
    add("VWAP 20", values, "up");
  }
  if (active.includes("Bollinger Bands")) {
    const middle: number[] = [],
      upper: number[] = [],
      lower: number[] = [];
    for (let i = 20; i <= closes.length; i++) {
      const window = closes.slice(i - 20, i);
      const avg = window.reduce((a, b) => a + b, 0) / 20;
      const distance = 2 * Math.sqrt(window.reduce((s, p) => s + (p - avg) ** 2, 0) / 20);
      middle.push(avg);
      upper.push(avg + distance);
      lower.push(avg - distance);
    }
    add("BB", middle, "peak");
    add("BB+", upper, "level");
    add("BB−", lower, "level");
  }
  if (active.includes("RSI")) {
    let gain = 0,
      loss = 0;
    const values: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      const change = closes[i] - closes[i - 1];
      gain = (gain * Math.min(i - 1, 13) + Math.max(change, 0)) / Math.min(i, 14);
      loss = (loss * Math.min(i - 1, 13) + Math.max(-change, 0)) / Math.min(i, 14);
      if (i >= 14) values.push(loss ? 100 - 100 / (1 + gain / loss) : gain ? 100 : 50);
    }
    add("RSI 14", values, "violet", 1);
  }
  if (active.includes("MACD")) {
    const fast = ema(closes, 12);
    const line = closes.length >= 26 ? ema(closes, 26).map((v, i) => fast[i + 14] - v) : [];
    const pane = active.includes("RSI") ? 2 : 1;
    add("MACD", line, "accent", pane);
    add("Signal", line.length >= 9 ? ema(line, 9) : [], "warning", pane);
  }
  return studies;
}
