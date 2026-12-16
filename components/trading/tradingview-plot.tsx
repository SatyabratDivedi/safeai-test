"use client";

import { useLayoutEffect, useRef } from "react";
import {
  AreaSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, HistogramSeries,
  LineSeries, LineStyle, type IPriceLine, type IPrimitivePaneRenderer, type Time, type UTCTimestamp, type SeriesMarker,
} from "lightweight-charts";
import type { Study } from "../../lib/trading/studies";
import type { structure, tradeLevels } from "../../lib/trading/chart";
import type { ChartInterval } from "../../lib/trading/chart-intervals";
import type { Candle } from "../../lib/trading/types";
import { liquidationEstimate, localTime, money, quote } from "./format";
import type { ChartView } from "./chart-history";
import type { Heatmap } from "./heatmap";

type Plot = {
  data: Candle[];
  ticker?: number;
  studies: Study[];
  decimals: number;
  marks: { at: number; label: string; kind: "long" | "short" | "gain" | "loss" | "signal" }[];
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
  let model: Plot;
  const chart = createChart(host, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: colors.surface }, textColor: colors.text,
      fontSize: 11, fontFamily: getComputedStyle(host).fontFamily, attributionLogo: true,
      panes: { separatorColor: colors.grid, enableResize: false },
    },
    localization: {
      priceFormatter: (n: number) => quote(n, model?.decimals ?? 2),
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
  const scale = chart.timeScale();
  scale.subscribeVisibleLogicalRangeChange(range => {
    if (!range || !model) return;
    const right = Math.ceil(range.to);
    const end = right < model.data.length - 1 ? model.data[right]?.start ?? null : null;
    onView({ nearStart: range.from < 10, end });
  });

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
  const indicators = new Map<string, ReturnType<typeof line>>();
  const events = createSeriesMarkers(price);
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
    const old = model?.data;
    const incremental = old && old[0] === next.data[0] && (old.length === next.data.length ||
      (old.length + 1 === next.data.length && old.at(-1) === next.data.at(-2))) &&
      old.at(-2) === next.data[old.length - 2];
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
    level("", ticker ?? latest.close, (ticker ?? latest.close) >= latest.open ? colors.up : colors.down);
    if (channel) {
      level("Resistance", channel.resistance, colors.warning);
      level("Support", channel.support, colors.accent);
    }
    if (trade) {
      level(trade.label.startsWith("Open") ? "Avg entry" : "AI entry", trade.entry, colors.peak);
      if ("liquidationPrice" in trade && trade.liquidationPrice) level("Liq", trade.liquidationPrice, colors.warning, false);
      level("TP", trade.takeProfit, colors.up);
      level("SL", trade.stopLoss, colors.down);
    }
    const candle = (c: Candle) => ({ ...c, time: time(c), value: c.close });
    const histogram = (c: Candle) => ({ time: time(c), value: c.volume,
      color: c.close >= c.open ? colors.volumeUp : colors.volumeDown });
    if (incremental) {
      if (old !== data) { price.update(candle(latest)); volume.update(histogram(latest)); }
    } else {
      price.setData(data.map(candle));
      volume.setData(data.map(histogram));
    }
    for (const { id, values, color, pane } of studies) {
      const previous = indicators.get(id);
      const series = previous ?? (pane === 0 ? line(colors[color]) : chart.addSeries(LineSeries, {
        ...hiddenLabels, color: colors[color], lineWidth: 1, title: id, lastValueVisible: true,
      }, pane + 1));
      if (!previous) {
        indicators.set(id, series);
        if (pane) chart.panes()[pane+1].setStretchFactor(1.7);
      }
      if (previous && incremental && values.length && Number.isFinite(values.at(-1))) {
        if (old !== data) series.update({ time: time(latest), value: values.at(-1)! });
      } else series.setData(values.map((value,i) => ({ time: time(data[data.length-values.length+i]), value }))
        .filter(v => Number.isFinite(v.value)));
    }
    const tradeMarks: SeriesMarker<Time>[] = model.marks
      .filter(m => m.at >= data[0].start && m.at < latest.start + interval.ms)
      .sort((a,b)=>a.at-b.at).map(({at,kind,label}) => ({
        time: (Math.floor(at/interval.ms)*interval.ms/1000) as UTCTimestamp,
        position: kind === "long" ? "belowBar" : "aboveBar",
        shape: kind === "long" ? "arrowUp" : kind === "short" ? "arrowDown" : "circle",
        color: kind === "signal" ? colors.warning : kind === "long" || kind === "gain" ? colors.up : colors.down,
        size: 1, text: label,
      }));
    events.setMarkers(tradeMarks);
    swings.setData(pivots.map(p => ({ time: time(data[p.index]), value: p.price })));
    markers.setMarkers(pivots.map(p => ({
      time: time(data[p.index]), position: p.high ? "aboveBar" : "belowBar",
      shape: "circle", size: 0, color: colors.peak, text: p.high ? "H" : "L",
    })));
    if (initial) {
      // Reserve room for the axis titles inside the plot, even on a phone.
      const labelWidth = host.getBoundingClientRect().width < 480 ? 0.24 : 0.08;
      const visible = Math.min(data.length, count, Math.max(36, Math.floor(host.clientWidth / 9)));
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
      chart.remove();
      onView({ nearStart: false, end: null });
    },
  };
}

export function TradingViewPlot({ plot, bars, interval, symbol, index, count, onCursor, onView }: {
  plot: Plot; bars: boolean; interval: ChartInterval; symbol: string; index: number; count: number; onCursor: Cursor; onView: (view: ChartView) => void;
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
