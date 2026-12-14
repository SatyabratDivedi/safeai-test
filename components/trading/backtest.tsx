"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { useHoverCard } from "@astryxdesign/core/HoverCard";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ArrowLeft, CalendarDays, Clock3 } from "lucide-react";
import { initialCapital, type BacktestTrade, type Day, type TradeOutcome } from "../../lib/trading/backtest";
import type { Symbol } from "../../lib/trading/types";
import { money, signed } from "./format";

const base = initialCapital * 100;
const price2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const price4 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const dollars = (cents: number) => (cents < 0 ? "−" : cents > 0 ? "+" : "") + "$" + money(Math.abs(cents) / 100);
const formatPrice = (value: number) => "$" + (Math.abs(value) >= 100 ? price2 : price4).format(value);
const tone = (n: number) => n > 0 ? "trade-positive" : n < 0 ? "trade-negative" : "";
const assetName = (symbol: Symbol) => symbol.replace(/USDT$/, "");
const assetTone = (symbol: Symbol) =>
  symbol === "BTCUSDT" ? "bt-asset-btc" : symbol === "ETHUSDT" ? "bt-asset-eth" : "bt-asset-sol";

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

function Curve({ days, onSelect }: { days: Day[]; onSelect: (index: number) => void }) {
  const [index, select] = useState<number>();
  const values = [0, ...days.map(day => day.balance - base)];
  const high = Math.max(100, ...values);
  const low = Math.min(...values);
  const y = (value: number) => 98 - 96 * (value - low) / (high - low);
  const x = (i: number) => 1000 * i / days.length;
  const path = values.map((v, i) => (i ? "L" : "M") + x(i) + " " + y(v)).join(" ");
  const active = days[index ?? days.length - 1];
  const pnl = active.balance - base;
  const activeTrades = active.trades?.length ?? 0;
  return (
    <VStack gap={3} className="trade-chart-card" padding={4}>
      <HStack align="center" justify="between" gap={2} wrap="wrap">
        <Heading level={2} className="trade-section-title">Cumulative P&amp;L</Heading>
        <Text color="secondary" type="supporting">
          {label(active.date)} · <strong className={tone(pnl)}>{dollars(pnl)}</strong>
          {activeTrades > 0 && ` · ${activeTrades} ${activeTrades === 1 ? "trade" : "trades"}`}
        </Text>
      </HStack>
      <figure className="bt-curve">
        {[high, (high + low) / 2, low].map(v => <small key={v} style={{ top: y(v) + "%" }}>{dollars(Math.round(v))}</small>)}
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img"
          aria-label={`Cumulative profit and loss from zero to ${dollars(values.at(-1)!)}`}
          onPointerLeave={() => select(undefined)}
          onClick={() => { if (index !== undefined) onSelect(index); }}
          onPointerMove={event => {
            const box = event.currentTarget.getBoundingClientRect();
            select(Math.max(0, Math.min(days.length - 1, Math.round((event.clientX - box.left) / box.width * days.length) - 1)));
          }}>
          <defs><linearGradient id="bt-fill" x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".28" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
          </linearGradient></defs>
          {[high, (high + low) / 2, low, 0].map((v, i) =>
            <line key={i} x2="1000" y1={y(v)} y2={y(v)} stroke={i === 3 ? "var(--color-text-secondary)" : "var(--color-border)"} vectorEffect="non-scaling-stroke" strokeDasharray="4 4" />)}
          <path d={path + " L1000 100 H0 Z"} fill="url(#bt-fill)" />
          <path d={path} stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" fill="none" strokeLinejoin="round" />
          {index !== undefined && <line x1={x(index + 1)} x2={x(index + 1)} y2="100" stroke="currentColor" />}
        </svg>
      </figure>
      <HStack justify="between">
        {[0, .33, .66, 1].map(f => <Text key={f} type="supporting" color="secondary">{days[Math.round(f * (days.length - 1))].date.slice(0, 7)}</Text>)}
      </HStack>
    </VStack>
  );
}

function Report({ days }: { days: Day[] }) {
  const months = days.filter(d => d.date.endsWith("-01")).map(d => {
    const entries = days.filter(item => item.date.startsWith(d.date.slice(0, 7)));
    return { start: days.indexOf(d), entries, pnl: entries.reduce((sum, item) => sum + item.pnl, 0) };
  });
  const lastMonth = months.at(-1)!;
  const [selected, choose] = useState(() => defaultDayIndex(lastMonth.entries, lastMonth.start));
  const day = days[selected] ?? days.at(-1)!;
  const dayTrades = day.trades ?? [];
  const month = months.find(m => m.entries.includes(day))!;
  const end = days.at(-1)!.balance;
  const pnl = end - base;
  const closedTrades = days.flatMap(d => d.trades ?? []);
  const wins = closedTrades.filter(t => t.pnl > 0).length;
  const winRate = closedTrades.length ? `${(wins / closedTrades.length * 100).toFixed(1)}%` : "—";

  return <>
    <section className="bt-stats" aria-label="Backtest summary statistics">
      {[
        ["Starting balance", "$" + money(initialCapital), ""],
        ["Ending balance", "$" + money(end / 100), ""],
        ["Total P&L", dollars(pnl), tone(pnl)],
        ["Return", signed(pnl / base * 100, "%"), tone(pnl)],
        ["Closed trades", String(closedTrades.length), ""],
        ["Win rate", winRate, closedTrades.length ? (wins / closedTrades.length >= 0.5 ? "trade-positive" : "") : ""],
      ].map(([name, value, valueClass]) => <VStack key={name} gap={1}>
        <Text color="secondary">{name}</Text><strong className={valueClass}>{value}</strong>
      </VStack>)}
    </section>
    <Curve days={days} onSelect={choose} />
    <section className="bt-calendar">
      <VStack className="trade-chart-card" padding={4} gap={4}>
        <Heading level={2} className="trade-section-title">Monthly P&amp;L</Heading>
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
      <VStack gap={2}>
        <Heading level={1} className="trade-title">12-month trade backtest</Heading>
        <Text color="secondary">Bybit · BTC, ETH &amp; SOL perpetuals · {days?.length ? label(days[0].date) + " – " + label(days.at(-1)!.date) + " UTC" : "Last 12 complete months"}</Text>
        <Text type="supporting" color="secondary">Safe Core weekday breakout rules without AI filtering. Gross results exclude fees, funding and slippage.</Text>
      </VStack>
      {!days ? <Text role="status">Replaying hourly market history…</Text> : days.length ? <Report days={days} /> :
        <HStack align="center" gap={3}><Text role="alert">Complete Bybit history is unavailable.</Text>
          <Button label="Retry" onClick={() => { setDays(undefined); retry(attempt + 1); }} /></HStack>}
      <Text color="secondary" type="supporting">Weekday-only UTC entries require 4H EMA 21/50 alignment with 6-bar (24h) persistence, rising 1H ADX ≥ 22, and 1.5× ATR ≤ 2.2%. Each entry risks 0.75% of the shared cash balance (capped at 10% margin at 10× leverage) at the next hourly open, with a 1.5× ATR stop and 2× reward target. Stops take priority when both levels are hit. Daily P&amp;L reflects realized results on the UTC day each trade closes. Open and close timestamps reflect hourly candle boundaries in UTC. A dash means no closed trades.</Text>
    </VStack>
  </AppShell>;
}
