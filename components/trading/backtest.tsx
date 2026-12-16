"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { useHoverCard } from "@astryxdesign/core/HoverCard";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ArrowLeft, CalendarDays, Clock3 } from "lucide-react";
import {
  initialCapital,
  summarizeBacktest,
  type BacktestSummary,
  type BacktestTrade,
  type Day,
  type MonthSummary,
  type TradeOutcome,
} from "../../lib/trading/backtest";
import type { Symbol } from "../../lib/trading/types";
import { money, signed } from "./format";

const base = initialCapital * 100;
const price2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const price4 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const dollars = (cents: number) => (cents < 0 ? "−" : cents > 0 ? "+" : "") + "$" + money(Math.abs(cents) / 100);
const plainDollars = (cents: number) => (cents < 0 ? "−" : "") + "$" + money(Math.abs(cents) / 100);
const formatPrice = (value: number) => "$" + (Math.abs(value) >= 100 ? price2 : price4).format(value);
const tone = (n: number) => n > 0 ? "trade-positive" : n < 0 ? "trade-negative" : "";
const assetName = (symbol: Symbol) => symbol.replace(/USDT$/, "");
const assetTone = (symbol: Symbol) =>
  symbol === "BTCUSDT" ? "bt-asset-btc" : symbol === "ETHUSDT" ? "bt-asset-eth" : "bt-asset-sol";
const monthShortNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortMonth = (ym: string) => {
  const [year, month] = ym.split("-");
  return `${monthShortNames[Number(month) - 1]} ${year.slice(2)}`;
};
const formatPct = (value: number, showPlus = true) =>
  `${showPlus && value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}%`;

function useContainerWidth(initial = 960) {
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setWidth(Math.max(280, Math.round(node.getBoundingClientRect().width)));
    update();
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.max(280, Math.round(entry.contentRect.width)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

const label = (date: string, full = false) => new Date(date).toLocaleDateString("en-US", {
  timeZone: "UTC", month: full ? "long" : "short", year: "numeric", day: full ? undefined : "numeric",
});

const shortDate = (ms: number) => new Date(ms).toLocaleDateString("en-US", {
  timeZone: "UTC", month: "short", day: "numeric",
});

function formatTradeTime(ms: number, dayDate: string, includeDate: boolean, isClose = false) {
  const dayEnd = Date.parse(`${dayDate}T00:00:00Z`) + 86_400_000;
  // A trade closed on the 23:00–24:00 candle belongs to dayDate; show 23:59 on dayDate instead of next day 00:00.
  const displayMs = isClose && ms === dayEnd ? ms - 60_000 : ms;
  const iso = new Date(displayMs).toISOString();
  const time = iso.slice(11, 16) + " UTC";
  return includeDate || iso.slice(0, 10) !== dayDate ? `${shortDate(displayMs)}, ${time}` : time;
}

function formatDuration(openedAt: number, closedAt: number) {
  const hours = Math.max(1, Math.round((closedAt - openedAt) / 3_600_000));
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  const rem = hours % 24;
  return rem ? `${days}d ${rem}h` : `${days}d`;
}

function outcomeMeta(outcome: TradeOutcome) {
  if (outcome === "tp") return { text: "TP hit", className: "trade-positive" };
  if (outcome === "sl") return { text: "SL hit", className: "trade-negative" };
  return { text: "Period close", className: "" };
}

function defaultDayIndex(entries: Day[], start: number) {
  for (let i = entries.length - 1; i >= 0; i--) {
    if ((entries[i].trades?.length ?? 0) > 0) return start + i;
  }
  return start + entries.length - 1;
}

function TradeSummaryCounts({ day }: { day: Day }) {
  const count = day.trades?.length ?? 0;
  if (!count) return <>No trades</>;
  return <>{count} {count === 1 ? "trade" : "trades"}</>;
}

function TradeCard({ trade, dayDate }: { trade: BacktestTrade; dayDate: string }) {
  const outcome = outcomeMeta(trade.outcome);
  const openDate = new Date(trade.openedAt).toISOString().slice(0, 10);
  const spansDays = openDate !== dayDate;
  const openText = formatTradeTime(trade.openedAt, dayDate, spansDays);
  const closeText = formatTradeTime(trade.closedAt, dayDate, spansDays, true);
  const hold = formatDuration(trade.openedAt, trade.closedAt);

  return (
    <article className="bt-trade-card">
      <VStack gap={2}>
        <HStack align="center" justify="between" gap={2} wrap="wrap">
          <HStack align="center" gap={1.5} wrap="wrap">
            <i className={`bt-asset-dot ${assetTone(trade.symbol)}`} aria-hidden />
            <strong className="bt-trade-symbol">{assetName(trade.symbol)}</strong>
            <strong className={`trade-pill bt-trade-pill ${trade.side === "Long" ? "trade-positive" : "trade-negative"}`}>
              {trade.side}
            </strong>
            <small className="trade-pill">{trade.leverage}×</small>
            <small className={`trade-pill bt-trade-pill ${outcome.className}`}>{outcome.text}</small>
          </HStack>
          <strong className={`bt-trade-pnl ${tone(trade.pnl)}`}>{dollars(trade.pnl)}</strong>
        </HStack>

        <dl className="bt-trade-prices">
          <VStack gap={0.5}>
            <dt>Entry</dt>
            <dd>{formatPrice(trade.entry)}</dd>
          </VStack>
          <VStack gap={0.5}>
            <dt>Exit</dt>
            <dd>{formatPrice(trade.exit)}</dd>
          </VStack>
          <VStack gap={0.5}>
            <dt>Take profit (TP)</dt>
            <dd className="trade-positive">{formatPrice(trade.takeProfit)}</dd>
          </VStack>
          <VStack gap={0.5}>
            <dt>Stop loss (SL)</dt>
            <dd className="trade-negative">{formatPrice(trade.stopLoss)}</dd>
          </VStack>
        </dl>

        <dl className="bt-trade-times">
          <VStack gap={0.5}>
            <dt><Clock3 size={12} aria-hidden /> Open time</dt>
            <dd><time dateTime={new Date(trade.openedAt).toISOString()}>{openText}</time></dd>
          </VStack>
          <VStack gap={0.5}>
            <dt><Clock3 size={12} aria-hidden /> Close time</dt>
            <dd>
              <time dateTime={new Date(trade.closedAt).toISOString()}>{closeText}</time>
              <small className="bt-trade-duration"> ({hold})</small>
            </dd>
          </VStack>
        </dl>
      </VStack>
    </article>
  );
}

function DayHoverContent({ day }: { day: Day }) {
  const trades = day.trades ?? [];
  return (
    <VStack gap={3}>
      <HStack align="center" justify="between" gap={3} className="bt-hover-header">
        <VStack gap={0.5}>
          <strong className="bt-hover-date">{label(day.date)} UTC</strong>
          <Text type="supporting" color="secondary">
            Balance ${money(day.balance / 100)} · <TradeSummaryCounts day={day} />
          </Text>
        </VStack>
        <strong className={`bt-hover-pnl ${tone(day.pnl)}`}>{dollars(day.pnl)}</strong>
      </HStack>
      {trades.length > 0 ? (
        <section className="bt-trade-list" aria-label={`Trades on ${label(day.date)}`}>
          {trades.map((trade, index) => (
            <TradeCard key={`${trade.symbol}-${trade.openedAt}-${trade.closedAt}-${index}`} trade={trade} dayDate={day.date} />
          ))}
        </section>
      ) : (
        <Text type="supporting" color="secondary">No trades on this day.</Text>
      )}
    </VStack>
  );
}

function DayCell({ day, dayNumber, isSelected, columnStart, onSelect }: {
  day: Day; dayNumber: number; isSelected: boolean; columnStart?: number; onSelect: () => void;
}) {
  const trades = day.trades ?? [];
  const hoverCard = useHoverCard({
    placement: "above",
    alignment: "center",
    delay: 120,
    hideDelay: 140,
    focusTrigger: "auto",
    touchTrigger: "auto",
    label: `${label(day.date)} trade details`,
  });

  return (
    <>
      <button
        ref={hoverCard.ref}
        type="button"
        aria-pressed={isSelected}
        aria-haspopup="dialog"
        aria-controls={hoverCard.isOpen ? hoverCard.id : undefined}
        aria-expanded={hoverCard.isOpen}
        onClick={onSelect}
        style={columnStart ? { gridColumnStart: columnStart } : undefined}
        className={tone(day.pnl)}
        aria-label={`${label(day.date)} ${dollars(day.pnl)}, ${trades.length} ${trades.length === 1 ? "trade" : "trades"}`}
      >
        {dayNumber}
        <strong>{day.pnl ? signed(day.pnl / 100) : "—"}</strong>
        {trades.length > 0 && (
          <small className="bt-day-count">{trades.length} {trades.length === 1 ? "trade" : "trades"}</small>
        )}
      </button>
      {hoverCard.renderHoverCard(<DayHoverContent day={day} />, { className: "bt-hover-card" })}
    </>
  );
}

function niceStep(range: number, targetTicks: number) {
  const raw = Math.max(range, 1) / Math.max(targetTicks, 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return mult * mag;
}

function PerformanceCurve({ days, summary, onSelect }: {
  days: Day[]; summary: BacktestSummary; onSelect: (index: number) => void;
}) {
  const { ref, width: w } = useContainerWidth(1000);
  const [hoverIndex, setHoverIndex] = useState<number>();
  const gradientId = useId().replace(/[^a-zA-Z0-9]/g, "");

  const compact = w < 560;
  const padL = compact ? 52 : 66;
  const padR = compact ? 14 : 22;
  const plotW = Math.max(120, w - padL - padR);
  const eqTop = 18;
  const eqBot = compact ? 182 : 224;
  const eqH = eqBot - eqTop;
  const ddTop = eqBot + 18;
  const ddBot = ddTop + (compact ? 74 : 92);
  const ddH = ddBot - ddTop;
  const totalH = ddBot + 28;

  const balancesUsd = summary.balances.map(v => v / 100);
  const rawMinBal = Math.min(...balancesUsd, initialCapital);
  const rawMaxBal = Math.max(...balancesUsd, initialCapital + 50);
  const eqStep = niceStep(Math.max(100, rawMaxBal - rawMinBal), 4);
  const minBal = Math.floor(rawMinBal / eqStep) * eqStep;
  const maxBal = Math.ceil(rawMaxBal / eqStep) * eqStep;
  const eqRange = Math.max(eqStep, maxBal - minBal);

  const xAt = (i: number) => padL + (i / Math.max(1, balancesUsd.length - 1)) * plotW;
  const yBal = (v: number) => eqTop + ((maxBal - v) / eqRange) * eqH;

  const eqTicks: number[] = [];
  for (let v = minBal; v <= maxBal + 0.01; v += eqStep) eqTicks.push(Math.round(v));

  const eqPoints = balancesUsd.map((v, i) => `${xAt(i).toFixed(1)},${yBal(v).toFixed(1)}`).join(" ");
  const eqArea = `${xAt(0).toFixed(1)},${eqBot.toFixed(1)} ${eqPoints} ${xAt(balancesUsd.length - 1).toFixed(1)},${eqBot.toFixed(1)}`;

  const maxDdAbs = Math.max(2, summary.maxDrawdownPct);
  const ddStep = maxDdAbs <= 10 ? 2 : maxDdAbs <= 25 ? 5 : 10;
  const minDd = -Math.ceil(maxDdAbs / ddStep) * ddStep;
  const yDd = (v: number) => ddTop + ((0 - v) / Math.max(1, -minDd)) * ddH;
  const ddTicks: number[] = [];
  for (let v = 0; v >= minDd - 0.01; v -= ddStep) ddTicks.push(Math.round(v));

  const ddPoints = summary.drawdowns.map((v, i) => `${xAt(i).toFixed(1)},${yDd(v).toFixed(1)}`).join(" ");
  const ddArea = `${xAt(0).toFixed(1)},${yDd(0).toFixed(1)} ${ddPoints} ${xAt(summary.drawdowns.length - 1).toFixed(1)},${yDd(0).toFixed(1)}`;

  const activeIdx = hoverIndex ?? days.length - 1;
  const activeDay = days[activeIdx] ?? days.at(-1)!;
  const activePnl = activeDay.balance - base;
  const activeDd = summary.drawdowns[activeIdx + 1] ?? 0;
  const activeTrades = activeDay.trades?.length ?? 0;

  const peakX = xAt(summary.peakIndex);
  const peakY = yBal(summary.peakBalance / 100);
  const peakOnRight = peakX > padL + plotW * 0.65;

  const hasDd = summary.maxDrawdownIndex >= 0 && summary.maxDrawdownPct > 0;
  const ddX = hasDd ? xAt(summary.maxDrawdownIndex + 1) : 0;
  const ddY = hasDd ? yDd(-summary.maxDrawdownPct) : 0;
  const ddOnRight = ddX > padL + plotW * 0.62;

  const handleMove = (clientX: number, rect: DOMRect) => {
    const ratio = (clientX - rect.left - padL) / plotW;
    const idx = Math.round(ratio * days.length) - 1;
    setHoverIndex(Math.max(0, Math.min(days.length - 1, idx)));
  };

  return (
    <VStack gap={3} className="trade-chart-card" padding={4}>
      <HStack align="center" justify="between" gap={2} wrap="wrap">
        <VStack gap={0.5}>
          <Heading level={2} className="trade-section-title">Equity Curve &amp; Underwater Drawdown</Heading>
          <Text color="secondary" type="supporting">
            Daily realized balance · shared ${money(initialCapital)} starting capital · click any day to inspect trades
          </Text>
        </VStack>
        <Text color="secondary" type="supporting" className="bt-mono">
          {label(activeDay.date)} · <strong>{plainDollars(activeDay.balance)}</strong> ·{" "}
          <strong className={tone(activePnl)}>{dollars(activePnl)}</strong> ·{" "}
          <strong className={activeDd < 0 ? "trade-negative" : ""}>
            DD {activeDd < 0 ? `−${Math.abs(activeDd).toFixed(2)}%` : "0.00%"}
          </strong>
          {activeTrades > 0 && ` · ${activeTrades} ${activeTrades === 1 ? "trade" : "trades"}`}
        </Text>
      </HStack>

      <figure className="bt-perf-chart" ref={ref}>
        <svg
          width={w}
          height={totalH}
          viewBox={`0 0 ${w} ${totalH}`}
          role="img"
          aria-label={`Equity curve from ${plainDollars(base)} to ${plainDollars(summary.endingBalance)} with max drawdown −${summary.maxDrawdownPct.toFixed(2)}%`}
          onPointerLeave={() => setHoverIndex(undefined)}
          onClick={() => { if (hoverIndex !== undefined) onSelect(hoverIndex); }}
          onPointerMove={event => handleMove(event.clientX, event.currentTarget.getBoundingClientRect())}
        >
          <defs>
            <linearGradient id={`${gradientId}-eq`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id={`${gradientId}-dd`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--market-down)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--market-down)" stopOpacity="0.34" />
            </linearGradient>
          </defs>

          {eqTicks.map(v => {
            const y = yBal(v);
            return (
              <g key={`eq-${v}`}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} className="bt-grid-line" />
                <text x={padL - 8} y={y + 4} textAnchor="end" className="bt-axis-label">
                  ${v.toLocaleString("en-US")}
                </text>
              </g>
            );
          })}

          {summary.months.map((m, i) => {
            const x = xAt(m.start + 1);
            const nextX = i + 1 < summary.months.length ? xAt(summary.months[i + 1].start + 1) : w - padR;
            const showLabel = !compact || i % 2 === 0;
            return (
              <g key={m.key}>
                <line x1={x} y1={eqTop} x2={x} y2={eqBot} className="bt-subgrid-line" />
                <line x1={x} y1={ddTop} x2={x} y2={ddBot} className="bt-subgrid-line" />
                {showLabel && (
                  <text x={(x + nextX) / 2} y={ddBot + 18} textAnchor="middle" className="bt-axis-month">
                    {shortMonth(m.key)}
                  </text>
                )}
              </g>
            );
          })}

          <line
            x1={padL} y1={yBal(initialCapital)} x2={w - padR} y2={yBal(initialCapital)}
            className="bt-baseline" strokeDasharray="4 4"
          />

          <polygon points={eqArea} fill={`url(#${gradientId}-eq)`} />
          <polyline points={eqPoints} fill="none" stroke="var(--color-accent)" strokeWidth="2.2" strokeLinejoin="round" />

          {summary.peakIndex > 0 && (
            <g>
              <circle cx={peakX} cy={peakY} r="4" fill="var(--market-up)" stroke="var(--color-background-surface)" strokeWidth="1.5" />
              <text
                x={peakOnRight ? peakX - 9 : peakX + 9}
                y={Math.max(eqTop + 10, peakY + 3)}
                textAnchor={peakOnRight ? "end" : "start"}
                className="bt-callout-up"
              >
                Peak {plainDollars(summary.peakBalance)}
              </text>
            </g>
          )}
          <circle
            cx={xAt(balancesUsd.length - 1)}
            cy={yBal(balancesUsd.at(-1)!)}
            r="3.8"
            fill="var(--color-accent)"
            stroke="var(--color-background-surface)"
            strokeWidth="1.5"
          />

          <line x1={padL} y1={eqBot + 9} x2={w - padR} y2={eqBot + 9} className="bt-divider-line" />

          {ddTicks.map(v => {
            const y = yDd(v);
            return (
              <g key={`dd-${v}`}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} className="bt-grid-line" />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" className="bt-axis-label">
                  {v < 0 ? `−${Math.abs(v)}%` : "0%"}
                </text>
              </g>
            );
          })}

          <polygon points={ddArea} fill={`url(#${gradientId}-dd)`} />
          <polyline points={ddPoints} fill="none" stroke="var(--market-down)" strokeWidth="1.7" strokeLinejoin="round" />

          {hasDd && (
            <g>
              <circle cx={ddX} cy={ddY} r="3.6" fill="var(--market-down)" stroke="var(--color-background-surface)" strokeWidth="1.4" />
              <text
                x={ddOnRight ? ddX - 8 : ddX + 8}
                y={Math.min(ddBot - 3, ddY + 4)}
                textAnchor={ddOnRight ? "end" : "start"}
                className="bt-callout-down"
              >
                Max DD −{summary.maxDrawdownPct.toFixed(2)}% ({days[summary.maxDrawdownIndex].date})
              </text>
            </g>
          )}

          {hoverIndex !== undefined && (
            <g>
              <line x1={xAt(hoverIndex + 1)} y1={eqTop} x2={xAt(hoverIndex + 1)} y2={ddBot} className="bt-crosshair" />
              <circle
                cx={xAt(hoverIndex + 1)}
                cy={yBal(balancesUsd[hoverIndex + 1])}
                r="4.5"
                fill="var(--color-accent)"
                stroke="var(--color-background-surface)"
                strokeWidth="1.6"
              />
              <circle
                cx={xAt(hoverIndex + 1)}
                cy={yDd(summary.drawdowns[hoverIndex + 1])}
                r="3.8"
                fill="var(--market-down)"
                stroke="var(--color-background-surface)"
                strokeWidth="1.4"
              />
            </g>
          )}
        </svg>
      </figure>
    </VStack>
  );
}

function MonthlyPnlChart({ months, activeMonthKey, onSelectMonth }: {
  months: MonthSummary[];
  activeMonthKey: string;
  onSelectMonth: (month: MonthSummary) => void;
}) {
  const { ref, width: w } = useContainerWidth(1000);
  const [hoveredKey, setHoveredKey] = useState<string>();

  const compact = w < 620;
  const padL = compact ? 52 : 66;
  const padR = compact ? 14 : 22;
  const padT = 36;
  const padB = compact ? 42 : 52;
  const totalH = compact ? 236 : 264;
  const plotW = Math.max(120, w - padL - padR);
  const plotH = totalH - padT - padB;

  const pnlsUsd = months.map(m => m.pnl / 100);
  const maxPosRaw = Math.max(10, ...pnlsUsd.map(v => Math.max(0, v)));
  const maxNegRaw = Math.max(10, ...pnlsUsd.map(v => Math.max(0, -v)));
  const step = niceStep(maxPosRaw + maxNegRaw, 5);
  const yMax = Math.ceil((maxPosRaw + step * 0.45) / step) * step;
  const yMin = -Math.ceil((maxNegRaw + step * 0.55) / step) * step;
  const yAt = (v: number) => padT + ((yMax - v) / (yMax - yMin)) * plotH;
  const zeroY = yAt(0);

  const ticks: number[] = [];
  for (let v = yMin; v <= yMax + 0.01; v += step) ticks.push(Math.round(v));

  const slotW = plotW / Math.max(1, months.length);
  const barW = Math.min(50, Math.max(14, slotW * 0.58));
  const showDollarLabels = slotW >= 54;
  const showSubCounts = slotW >= 62;

  const focused = months.find(m => m.key === (hoveredKey ?? activeMonthKey)) ?? months.at(-1)!;

  return (
    <VStack gap={3} className="trade-chart-card" padding={4}>
      <HStack align="center" justify="between" gap={2} wrap="wrap">
        <VStack gap={0.5}>
          <Heading level={2} className="trade-section-title">Monthly Profit &amp; Loss Breakdown</Heading>
          <Text color="secondary" type="supporting">
            Gross $ P&amp;L, monthly % return, and Long/Short trade count · click a month to inspect its calendar
          </Text>
        </VStack>
        <Text color="secondary" type="supporting" className="bt-mono">
          {label(focused.entries[0].date, true)} ·{" "}
          <strong className={tone(focused.pnl)}>{dollars(focused.pnl)} ({formatPct(focused.returnPct)})</strong> ·{" "}
          {focused.longs}L/{focused.shorts}S · {focused.wins}W/{focused.losses}L
        </Text>
      </HStack>

      <figure className="bt-monthly-chart" ref={ref}>
        <svg
          width={w}
          height={totalH}
          viewBox={`0 0 ${w} ${totalH}`}
          role="img"
          aria-label="Monthly profit and loss breakdown bar chart"
          onPointerLeave={() => setHoveredKey(undefined)}
        >
          {ticks.map(v => {
            const y = yAt(v);
            return (
              <g key={`m-${v}`}>
                <line
                  x1={padL} y1={y} x2={w - padR} y2={y}
                  className={v === 0 ? "bt-zero-line" : "bt-grid-line"}
                />
                <text x={padL - 8} y={y + 4} textAnchor="end" className="bt-axis-label">
                  {v === 0 ? "$0" : v > 0 ? `+$${v}` : `−$${Math.abs(v)}`}
                </text>
              </g>
            );
          })}

          {months.map((m, idx) => {
            const cx = padL + slotW * idx + slotW / 2;
            const x = cx - barW / 2;
            const pnlUsd = m.pnl / 100;
            const isPos = m.pnl >= 0;
            const yVal = yAt(pnlUsd);
            const top = isPos ? yVal : zeroY;
            const height = Math.max(2, Math.abs(yVal - zeroY));
            const isActive = m.key === activeMonthKey;
            const isHovered = m.key === hoveredKey;
            const barFill = m.pnl > 0 ? "var(--market-up)" : m.pnl < 0 ? "var(--market-down)" : "var(--color-border-control)";

            return (
              <g
                key={m.key}
                className="bt-month-bar"
                role="button"
                tabIndex={0}
                aria-pressed={isActive}
                aria-label={`${label(m.entries[0].date, true)}: ${dollars(m.pnl)} (${formatPct(m.returnPct)}), ${m.longs} long, ${m.shorts} short, ${m.wins} of ${m.trades} wins`}
                onPointerEnter={() => setHoveredKey(m.key)}
                onClick={() => onSelectMonth(m)}
                onKeyDown={event => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectMonth(m);
                  }
                }}
              >
                <rect
                  x={padL + slotW * idx + 2}
                  y={padT - 12}
                  width={Math.max(4, slotW - 4)}
                  height={plotH + padB}
                  rx={6}
                  className={isActive || isHovered ? "bt-bar-slot-active" : "bt-bar-slot"}
                />
                <rect
                  x={x}
                  y={top}
                  width={barW}
                  height={height}
                  rx={4}
                  fill={barFill}
                  fillOpacity={isActive || isHovered ? 1 : 0.86}
                />
                {showDollarLabels && (
                  <>
                    <text
                      x={cx}
                      y={isPos ? top - 16 : top + height + 12}
                      textAnchor="middle"
                      className={m.pnl > 0 ? "bt-bar-val-up" : m.pnl < 0 ? "bt-bar-val-down" : "bt-axis-label"}
                    >
                      {dollars(m.pnl)}
                    </text>
                    <text
                      x={cx}
                      y={isPos ? top - 5 : top + height + 23}
                      textAnchor="middle"
                      className="bt-bar-pct"
                    >
                      {formatPct(m.returnPct)}
                    </text>
                  </>
                )}
                <text
                  x={cx}
                  y={totalH - (showSubCounts ? 22 : 12)}
                  textAnchor="middle"
                  className={isActive ? "bt-axis-month-active" : "bt-axis-month"}
                >
                  {compact ? shortMonth(m.key).split(" ")[0] : shortMonth(m.key)}
                </text>
                {showSubCounts && (
                  <text x={cx} y={totalH - 7} textAnchor="middle" className="bt-bar-sub">
                    {m.longs}L·{m.shorts}S ({m.wins}/{m.trades})
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </figure>
    </VStack>
  );
}

function BreakdownCards({ summary }: { summary: BacktestSummary }) {
  const maxAsset = Math.max(1, ...summary.byAsset.map(item => Math.abs(item.pnl)));
  const maxDirection = Math.max(1, ...summary.byDirection.map(item => Math.abs(item.pnl)));

  return (
    <section className="bt-breakdown" aria-label="Asset and direction performance breakdown">
      <VStack className="trade-chart-card" padding={4} gap={3}>
        <HStack align="center" justify="between" gap={2} wrap="wrap">
          <Heading level={2} className="trade-section-title">Breakdown by Asset</Heading>
          <Text color="secondary" type="supporting">Gross P&amp;L · trades · win rate</Text>
        </HStack>
        <VStack gap={3}>
          {summary.byAsset.map(item => {
            const widthPct = item.trades ? Math.max(3, (Math.abs(item.pnl) / maxAsset) * 100) : 0;
            return (
              <section key={item.symbol} className="bt-bar-row">
                <strong className="bt-mono">{assetName(item.symbol)}</strong>
                <i className="bt-bar-track" aria-hidden>
                  <i className={`bt-bar-fill ${assetTone(item.symbol)}`} style={{ width: `${widthPct.toFixed(1)}%` }} />
                </i>
                <Text type="supporting" className="bt-mono bt-bar-metric">
                  <strong className={tone(item.pnl)}>{dollars(item.pnl)}</strong>
                  <small> ({item.trades}t · {item.winRatePct.toFixed(1)}%)</small>
                </Text>
              </section>
            );
          })}
        </VStack>
      </VStack>

      <VStack className="trade-chart-card" padding={4} gap={3}>
        <HStack align="center" justify="between" gap={2} wrap="wrap">
          <Heading level={2} className="trade-section-title">Breakdown by Direction</Heading>
          <Text color="secondary" type="supporting">Long vs Short</Text>
        </HStack>
        <VStack gap={3}>
          {summary.byDirection.map(item => {
            const widthPct = item.trades ? Math.max(3, (Math.abs(item.pnl) / maxDirection) * 100) : 0;
            return (
              <section key={item.side} className="bt-bar-row">
                <strong className="bt-mono">{item.side}</strong>
                <i className="bt-bar-track" aria-hidden>
                  <i
                    className={`bt-bar-fill ${item.side === "Long" ? "bt-side-long" : "bt-side-short"}`}
                    style={{ width: `${widthPct.toFixed(1)}%` }}
                  />
                </i>
                <Text type="supporting" className="bt-mono bt-bar-metric">
                  <strong className={tone(item.pnl)}>{dollars(item.pnl)}</strong>
                  <small> ({item.trades}t · {item.winRatePct.toFixed(1)}%)</small>
                </Text>
              </section>
            );
          })}
        </VStack>
        <Text type="supporting" color="secondary" className="bt-fee-note">
          Gross P&amp;L excludes exchange fees &amp; funding; est. Bybit taker fees (0.055%/side): ~{plainDollars(summary.estimatedFeesCents)}.
        </Text>
      </VStack>
    </section>
  );
}

function Report({ days }: { days: Day[] }) {
  const summary = useMemo(() => summarizeBacktest(days), [days]);
  const months = summary.months;
  const lastMonth = months.at(-1)!;
  const [selected, choose] = useState(() => defaultDayIndex(lastMonth.entries, lastMonth.start));
  const day = days[selected] ?? days.at(-1)!;
  const dayTrades = day.trades ?? [];
  const month = months.find(m => m.entries.includes(day)) ?? lastMonth;
  const longCount = summary.byDirection.find(d => d.side === "Long")?.trades ?? 0;
  const shortCount = summary.byDirection.find(d => d.side === "Short")?.trades ?? 0;
  const pfLabel = summary.profitFactor === null ? "—" : summary.profitFactor.toFixed(2);

  return <>
    <section className="bt-stats" aria-label="Backtest summary statistics">
      {[
        {
          name: "Final equity",
          value: plainDollars(summary.endingBalance),
          sub: `from ${plainDollars(summary.startingBalance)}`,
          valueClass: tone(summary.netPnl),
        },
        {
          name: "Net return",
          value: formatPct(summary.returnPct),
          sub: `${dollars(summary.netPnl)} gross`,
          valueClass: tone(summary.netPnl),
        },
        {
          name: "Max drawdown",
          value: summary.maxDrawdownPct > 0 ? `−${summary.maxDrawdownPct.toFixed(2)}%` : "0.00%",
          sub: summary.maxDrawdownCents > 0 ? `−${plainDollars(summary.maxDrawdownCents)} peak–trough` : "No drawdown",
          valueClass: summary.maxDrawdownPct > 0 ? "trade-negative" : "",
        },
        {
          name: "Total trades",
          value: String(summary.totalTrades),
          sub: `${longCount} Long / ${shortCount} Short`,
          valueClass: "",
        },
        {
          name: "Win rate / PF",
          value: summary.totalTrades ? `${summary.winRatePct.toFixed(1)}%` : "—",
          sub: `PF ${pfLabel} (${summary.wins}W / ${summary.losses}L)`,
          valueClass: "bt-kpi-accent",
        },
        {
          name: "Green months",
          value: `${summary.greenMonths} / ${months.length}`,
          sub: `Est. fees ~${plainDollars(Math.round(summary.estimatedFeesCents / 100) * 100)}`,
          valueClass: summary.greenMonths > months.length / 2 ? "trade-positive" : "",
        },
      ].map(({ name, value, sub, valueClass }) => (
        <VStack key={name} gap={1} className="bt-kpi">
          <Text color="secondary" type="supporting" className="bt-kpi-label">{name}</Text>
          <strong className={`bt-mono ${valueClass}`}>{value}</strong>
          <small className="bt-kpi-sub bt-mono">{sub}</small>
        </VStack>
      ))}
    </section>

    <PerformanceCurve days={days} summary={summary} onSelect={choose} />
    <MonthlyPnlChart
      months={months}
      activeMonthKey={month.key}
      onSelectMonth={target => choose(defaultDayIndex(target.entries, target.start))}
    />
    <BreakdownCards summary={summary} />

    <section className="bt-calendar">
      <VStack className="trade-chart-card" padding={4} gap={4}>
        <Heading level={2} className="trade-section-title">Monthly Calendar</Heading>
        <section className="bt-months">
          {months.map(m => <button type="button" key={m.start} aria-pressed={month === m} onClick={() => choose(defaultDayIndex(m.entries, m.start))}>
            {label(m.entries[0].date, true)}<strong className={tone(m.pnl)}>{dollars(m.pnl)}</strong>
          </button>)}
        </section>
      </VStack>
      <VStack className="trade-chart-card" padding={4} gap={4}>
        <HStack justify="between" align="center" gap={2} wrap="wrap">
          <HStack gap={2} align="center">
            <CalendarDays size={18} aria-hidden />
            <Heading level={2} className="trade-section-title">{label(day.date, true)}</Heading>
          </HStack>
          <strong className={tone(month.pnl)}>{dollars(month.pnl)}</strong>
        </HStack>
        <Text color="secondary" type="supporting">Hover any day to preview trades, or click a day to pin its full details below.</Text>
        <section className="bt-days" aria-label="Daily P&L in USD">
          {["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d => <small key={d}>{d}</small>)}
          {month.entries.map((d, i) => (
            <DayCell
              key={d.date}
              day={d}
              dayNumber={i + 1}
              isSelected={day === d}
              columnStart={i === 0 ? new Date(d.date).getUTCDay() + 1 : undefined}
              onSelect={() => choose(month.start + i)}
            />
          ))}
        </section>
        <VStack gap={3} className="bt-day-details" aria-live="polite">
          <HStack align="center" justify="between" gap={2} wrap="wrap">
            <Text color="secondary" type="supporting">
              <strong className="bt-selected-date">{label(day.date)}</strong> · <strong className={tone(day.pnl)}>{dollars(day.pnl)}</strong> · Closing balance ${money(day.balance / 100)} · <TradeSummaryCounts day={day} />
            </Text>
          </HStack>
          {dayTrades.length > 0 ? (
            <section className="bt-trade-list bt-trade-list-grid" aria-label={`Trade details for ${label(day.date)}`}>
              {dayTrades.map((trade, index) => (
                <TradeCard key={`${trade.symbol}-${trade.openedAt}-${trade.closedAt}-${index}`} trade={trade} dayDate={day.date} />
              ))}
            </section>
          ) : (
            <Text color="secondary" type="supporting">No trades on {label(day.date)}.</Text>
          )}
        </VStack>
      </VStack>
    </section>
  </>;
}

export function Backtest() {
  const [days, setDays] = useState<Day[]>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/backtest", { cache: "no-store", signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).then(setDays).catch(() => { if (!controller.signal.aborted) setDays([]); });
    return () => controller.abort();
  }, [attempt]);
  return <AppShell height="auto" variant="wash">
    <VStack className="trade-workspace" gap={5}>
      <HStack align="center" justify="between">
        <Button label="TradePilot" href="/" variant="ghost" icon={<ArrowLeft size={16} />} />
        <Text color="secondary">Public view · Simulation</Text>
      </HStack>
      <HStack align="end" justify="between" gap={3} wrap="wrap">
        <VStack gap={2}>
          <Heading level={1} className="trade-title">12-month trade backtest</Heading>
          <Text color="secondary">Bybit · BTC, ETH &amp; SOL perpetuals · {days?.length ? label(days[0].date) + " – " + label(days.at(-1)!.date) + " UTC" : "Last 12 complete months"}</Text>
          <Text type="supporting" color="secondary">Safe Core weekday breakout rules without AI filtering. Gross results exclude fees, funding and slippage.</Text>
        </VStack>
        <small className="trade-pill bt-rules-pill bt-mono">10× Lev · 0.75% Risk · 2:1 R:R · Weekdays UTC</small>
      </HStack>
      {!days ? <Text role="status">Replaying hourly market history…</Text> : days.length ? <Report days={days} /> :
        <HStack align="center" gap={3}><Text role="alert">Complete Bybit history is unavailable.</Text>
          <Button label="Retry" onClick={() => { setDays(undefined); retry(attempt + 1); }} /></HStack>}
      <Text color="secondary" type="supporting">Weekday-only UTC entries require 4H EMA 21/50 alignment with 6-bar (24h) persistence, rising 1H ADX ≥ 22, and 1.5× ATR ≤ 2.2%. Each entry risks 0.75% of the shared cash balance (capped at 10% margin at 10× leverage) at the next hourly open, with a 1.5× ATR stop and 2× reward target. Stops take priority when both levels are hit. Daily P&amp;L reflects realized results on the UTC day each trade closes. Open and close timestamps reflect hourly candle boundaries in UTC. A dash means no closed trades.</Text>
    </VStack>
  </AppShell>;
}
