"use client";

import { useLayoutEffect, useRef } from "react";
import {
  AreaSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, HistogramSeries,
  LineSeries, LineStyle, type IPriceLine, type IPrimitivePaneRenderer, type Time, type UTCTimestamp,
} from "lightweight-charts";
import type { averages, structure, tradeLevels } from "../../lib/trading/chart";
import type { ChartInterval } from "../../lib/trading/chart-intervals";
import type { Candle, Symbol } from "../../lib/trading/types";
import { liquidationEstimate, localTime, money } from "./format";
import type { ChartView } from "./chart-history";
import type { Heatmap } from "./heatmap";

type Plot = {
  data: Candle[];
  ticker?: number;
  studies: ReturnType<typeof averages>;
  pivots: ReturnType<typeof structure>;
  channel: { support: number; resistance: number } | null;
  trade: ReturnType<typeof tradeLevels> | undefined;
  map: Heatmap;
};

type Cursor = (start: number | null) => void;

// Lightweight Charts parses RGB strings. Resolve the theme's OKLCH tokens once per chart.
function palette(host: HTMLElement) {
  const style = getComputedStyle(host);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  function rgb(token: string, alpha = 1) {
    ctx.fillStyle = style.getPropertyValue(token).trim();
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return {
    up: rgb("--market-up"), down: rgb("--market-down"), accent: rgb("--color-accent"),
    volumeUp: rgb("--market-up", 0.4), volumeDown: rgb("--market-down", 0.4), fill: rgb("--color-accent", 0.35),
    peak: rgb("--wave-peak"), warning: rgb("--market-warning"), violet: rgb("--sol-violet"),
    level: rgb("--color-accent", 0.55), swing: rgb("--wave-peak", 0.6),
    grid: rgb("--color-border", 0.55), text: rgb("--color-text-secondary"), surface: rgb("--color-background-surface"),
  };
}

function mountPlot(host: HTMLElement, bars: boolean, interval: ChartInterval, count: number, onCursor: Cursor, onView: (view: ChartView) => void) {
  const colors = palette(host);
  const time = (c: Candle) => (c.start / 1000) as UTCTimestamp;
  const formatTime = (t: Time) => localTime(Number(t) * 1000);
  const chart = createChart(host, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: colors.surface }, textColor: colors.text,
      fontFamily: getComputedStyle(host).fontFamily, attributionLogo: true,
      panes: { separatorColor: colors.grid, enableResize: false },
    },
    localization: {
      priceFormatter: money,
      timeFormatter: (t: Time) => new Date(Number(t) * 1000).toLocaleString([], {
        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
      }),
    },
    grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid, style: LineStyle.Dotted } },
    timeScale: {
      timeVisible: true, secondsVisible: false, tickMarkFormatter: (t: Time) => {
        const date = new Date(Number(t) * 1000);
        return interval.label !== "24H" && date.getHours() * 60 + date.getMinutes() >= interval.ms / 60_000 ? formatTime(t)
          : date.toLocaleDateString([], { month: "short", day: "numeric" });
      },
      fixLeftEdge: true,
      borderColor: colors.grid, lockVisibleTimeRangeOnResize: true, minBarSpacing: 0.2,
    },
    rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
    handleScroll: { vertTouchDrag: false },
  });
  let model: Plot;
  const scale = chart.timeScale();
  scale.subscribeVisibleLogicalRangeChange(range => {
    if (!range || !model) return;
    const right = Math.ceil(range.to);
    const end = right < model.data.length - 1 ? model.data[right]?.start ?? null : null;
    onView({ nearStart: range.from < 10, end });
  });

  // Horizontal trackpad gestures, pinch and Ctrl+wheel use the native chart controls.
  function pan(event: WheelEvent) {
    if (event.ctrlKey || event.metaKey || !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scale.width() : 1;
    const delta = event.deltaY * unit / scale.options().barSpacing;
    event.preventDefault();
    event.stopPropagation();
    scale.scrollToPosition(Math.min(count * 0.25, scale.scrollPosition() - delta), false);
  }
  host.addEventListener("wheel", pan, { capture: true, passive: false });
  const hiddenLabels = { lastValueVisible: false, priceLineVisible: false };
  const price = bars
    ? chart.addSeries(CandlestickSeries, {
        ...hiddenLabels, upColor: colors.up, downColor: colors.down,
        wickUpColor: colors.up, wickDownColor: colors.down, borderVisible: false,
      })
    : chart.addSeries(AreaSeries, {
        ...hiddenLabels, lineColor: colors.accent, lineWidth: 2,
        topColor: colors.fill, bottomColor: "transparent",
      });
  const volume = chart.addSeries(HistogramSeries, {
    ...hiddenLabels, priceScaleId: "volume", priceFormat: { type: "volume" },
  }, 1);
  chart.panes()[0].setStretchFactor(5);
  chart.panes()[1].setStretchFactor(1);
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.12, bottom: 0 } });
  const line = (color: string) => chart.addSeries(LineSeries, {
    ...hiddenLabels, color, lineWidth: 1, crosshairMarkerVisible: false,
    // Keep distant studies from compressing the visible price action.
    autoscaleInfoProvider: () => null,
  });
  const ema = { 9: line(colors.warning), 21: line(colors.accent), 200: line(colors.peak) };
  const swings = line(colors.swing);
  const markers = createSeriesMarkers(swings);
  const lines: IPriceLine[] = [];
  let bounds: number[] = [];
  const bands: { left: number; center: number; title: string }[] = [];

  // Draw in pane coordinates on every zoom, pan and rescale, below the price series.
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width } }) => {
        const { map, trade, data } = model;
        const x = (index: number) => chart.timeScale().timeToCoordinate(time(data[index]));
        const y = (value: number) => price.priceToCoordinate(value);
        const band = (left: number | null, a: number, b: number, color: string, opacity: number) => {
          const top = y(a), bottom = y(b);
          if (left == null || top == null || bottom == null) return;
          ctx.globalAlpha = opacity;
          ctx.fillStyle = color;
          ctx.fillRect(left, top, width - left, bottom - top);
        };

        if (trade) {
          const left = x(data.length - 1);
          if (trade.takeProfit != null) band(left, trade.entry, trade.takeProfit, colors.up, 0.16);
          if (trade.stopLoss != null) band(left, trade.entry, trade.stopLoss, colors.down, 0.16);
        }
        bands.length = 0;
        if (!map.peak || (scale.getVisibleLogicalRange()?.to ?? 0) < data.length - 1) return;
        for (const level of map.levels) {
          const center = y(level.price);
          if (center == null) continue;
          const ratio = level.intensity / map.peak.intensity;
          const strength = Math.sqrt(ratio);
          const length = width * (0.05 + strength * 0.55);
          const height = 1 + 2 * strength;
          bands.push({ left: width - length, center,
            title: `${level.side} · ${money(level.price)} · Est. $${liquidationEstimate(level.intensity)}` });
          ctx.globalAlpha = 0.08 + 0.38 * ratio;
          ctx.fillStyle = `color-mix(in oklab, ${colors.warning} ${ratio * 100}%, ${colors.violet})`;
          ctx.fillRect(width - length, center - height / 2, length, height);
        }
      });
    },
  };
  const views = [{ zOrder: () => "bottom" as const, renderer: () => renderer }];
  price.attachPrimitive({
    paneViews: () => views,
    autoscaleInfo: (_, end) => bounds.length && end >= model.data.length - 1 ? {
      priceRange: { minValue: Math.min(...bounds), maxValue: Math.max(...bounds) },
    } : null,
  });

  chart.subscribeCrosshairMove(({ time, point, sourceEvent, paneIndex }) => {
    const pointer = sourceEvent ? { x: sourceEvent.localX, y: sourceEvent.localY } : point;
    const band = paneIndex === 0 && pointer && bands.findLast(b => pointer.x >= b.left && Math.abs(pointer.y - b.center) <= 3);
    host.title = band ? band.title : "";
    onCursor(typeof time === "number" ? time * 1000 : null);
  });

  function update(next: Plot) {
    const initial = !model;
    model = next;
    const { data, ticker, studies, pivots, trade, channel } = model;
    const latest = data.at(-1)!;
    bounds = [];
    for (const item of lines) price.removePriceLine(item);
    lines.length = 0;
    function level(title: string, value: number | null, color: string, label = true) {
      if (value == null) return;
      if (label) bounds.push(value);
      lines.push(price.createPriceLine({
        title, price: value, color, axisLabelVisible: label, axisLabelTextColor: colors.surface,
        lineWidth: 1, lineStyle: label ? LineStyle.Dashed : LineStyle.Dotted,
      }));
    }
    level(ticker == null ? "Close" : "Last", ticker ?? latest.close, latest.close >= latest.open ? colors.up : colors.down);
    if (channel) {
      level("High", channel.resistance, colors.level, false);
      level("Low", channel.support, colors.level, false);
    }
    if (trade) {
      level("Entry", trade.entry, colors.peak);
      level("TP", trade.takeProfit, colors.up);
      level("SL", trade.stopLoss, colors.down);
    }
    price.setData(data.map(c => ({
      time: time(c), open: c.open, high: c.high, low: c.low, close: c.close, value: c.close,
    })));
    volume.setData(data.map(c => ({
      time: time(c), value: c.volume,
      color: c.close >= c.open ? colors.volumeUp : colors.volumeDown,
    })));
    for (const period of [9, 21, 200] as const) {
      const values = studies.find(s => s.period === period)?.values ?? [];
      ema[period].setData(values.map((value, i) => ({ time: time(data[data.length - values.length + i]), value })));
    }
    swings.setData(pivots.map(p => ({ time: time(data[p.index]), value: p.price })));
    markers.setMarkers(pivots.map(p => ({
      time: time(data[p.index]), position: p.high ? "aboveBar" : "belowBar",
      shape: "circle", size: 0, color: colors.peak, text: p.high ? "H" : "L",
    })));
    if (initial) {
      // Reserve room for the axis titles inside the plot, even on a phone.
      const labelWidth = host.getBoundingClientRect().width < 480 ? 0.24 : 0.08;
      const visible = Math.min(data.length, count);
      const space = Math.max(1, visible * Math.max(labelWidth, trade ? 0.16 : 0));
      scale.setVisibleLogicalRange({ from: data.length - visible, to: data.length - 1 + space });
    }
  }

  return {
    update,
    focus(candle: Candle | null) {
      if (candle) {
        const range = scale.getVisibleLogicalRange();
        const index = model.data.indexOf(candle);
        if (range && (index < range.from || index > range.to)) {
          const from = index < range.from ? index : index - (range.to - range.from);
          scale.setVisibleLogicalRange({ from, to: from + (range.to - range.from) });
        }
        chart.setCrosshairPosition(candle.close, time(candle), price);
      } else chart.clearCrosshairPosition();
      onCursor(candle?.start ?? null);
    },
    remove() {
      host.removeEventListener("wheel", pan, true);
      chart.remove();
      onView({ nearStart: false, end: null });
    },
  };
}

export function TradingViewPlot({ plot, bars, interval, symbol, index, count, onCursor, onView }: {
  plot: Plot; bars: boolean; interval: ChartInterval; symbol: Symbol; index: number; count: number; onCursor: Cursor; onView: (view: ChartView) => void;
}) {
  const host = useRef<HTMLElement>(null);
  const instance = useRef<ReturnType<typeof mountPlot> | null>(null);
  useLayoutEffect(() => {
    const chart = mountPlot(host.current!, bars, interval, count, onCursor, onView);
    instance.current = chart;
    return () => {
      instance.current = null;
      chart.remove();
      onCursor(null);
    };
  }, [bars, interval, count, onCursor, onView]);
  useLayoutEffect(() => instance.current?.update(plot), [plot, bars, interval, count, onCursor, onView]);

  const last = plot.data.length - 1;
  const current = plot.data[index];
  return <section ref={host} className="plot" role="slider" tabIndex={0}
    aria-label={`${symbol} ${interval.label.toLowerCase()} ${bars ? "candlestick" : "line"} chart`}
    aria-valuemin={0} aria-valuemax={last} aria-valuenow={index}
    aria-valuetext={`${new Date(current.start).toLocaleString()} · ${money(current.close)}`}
    onBlur={() => instance.current?.focus(null)}
    onKeyDown={event => {
      if (event.key === "Escape") instance.current?.focus(null);
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? last : index + (event.key === "ArrowLeft" ? -1 : 1);
      instance.current?.focus(plot.data[Math.max(0, Math.min(last, next))]);
    }} />;
}
