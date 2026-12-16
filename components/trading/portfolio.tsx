"use client";

import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { ChevronDown, FlaskConical, Wallet } from "lucide-react";
import type { Day } from "../../lib/trading/backtest";
import {
  metrics,
  performance,
  replayHistory,
  windows,
  type Metric,
  type Point,
  type Trade,
  type WindowKey,
} from "../../lib/trading/performance";
import type { AccountRecords, Dashboard, EquitySample, PerformanceHistory } from "../../lib/trading/types";
import { Coin } from "./coin";
import { useResource } from "./feeds";
import { duration, localDateTime, localTime, money, signed, tone } from "./format";

function label(value: number, metric: Metric) {
  return metric === "Equity" ? money(value) : signed(value, metric === "Net P&L" ? "" : "%");
}

const EquityCurve = memo(function EquityCurve({
  points,
  trades,
  metric,
}: {
  points: Point[];
  trades: Trade[];
  metric: Metric;
}) {
  const ref = useRef<HTMLElement>(null);
  const [size, resize] = useState({ width: 800, height: 170 });
  const [hover, setHover] = useState<number>();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      resize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const { width: w, height: h } = size;
  const model = useMemo(() => {
    const all = points.flatMap((p) => (p[metric] == null ? [] : [{ time: p.at, value: p[metric]! }]));
    if (all.length < 2) return null;
    const first = all[0],
      last = all.at(-1)!;
    const base = metric === "Equity" ? first.value : 0;
    const low = all.reduce((v, p) => Math.min(v, p.value), base),
      high = all.reduce((v, p) => Math.max(v, p.value), base);
    const pad = high === low ? Math.max(0.01, Math.abs(high) * 0.001) : (high - low) * 0.12;
    const x0 = w < 500 ? 10 : 68,
      x1 = w - Math.max(72, label(last.value, metric).length * 7 + 20);
    const x = (t: number) => x0 + ((t - first.time) / (last.time - first.time)) * (x1 - x0);
    const y = (v: number) => 8 + ((high + pad - v) / (high - low + 2 * pad)) * (h - 37);
    const rows = all.map((p) => ({ ...p, x: x(p.time), y: y(p.value) }));
    // Keep the extrema of every screen column, even on very long histories.
    const shown: typeof rows = [];
    for (let i = 0; i < rows.length; ) {
      let j = i,
        min = i,
        max = i;
      while (j < rows.length && Math.floor(rows[j].x) === Math.floor(rows[i].x)) {
        if (rows[j].value < rows[min].value) min = j;
        if (rows[j].value > rows[max].value) max = j;
        j++;
      }
      for (const k of new Set([i, Math.min(min, max), Math.max(min, max), j - 1])) shown.push(rows[k]);
      i = j;
    }
    const path = shown.map((p, i) => (i ? "L" : "M") + p.x.toFixed(2) + "," + p.y.toFixed(2)).join("");
    let edge = -Infinity,
      textEdge = -Infinity;
    const marks = [...trades]
      .sort((a, b) => a.at - b.at)
      .map((t) => {
        const pos = x(t.at);
        let lo = 0,
          hi = rows.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (rows[mid].time < t.at) lo = mid + 1;
          else hi = mid;
        }
        const row = rows[lo];
        const visible = pos - edge > (w < 500 ? 25 : 31);
        const showLabel = visible && pos - textEdge > 80 && pos < x1 - 35 && pos > 24 && w >= 490;
        if (visible) edge = pos;
        if (showLabel) textEdge = pos;
        return { ...t, x: pos, y: row.y, visible, showLabel };
      });
    return { rows, path, marks, x0, x1, baseline: y(base), first, last, low, high, y };
  }, [metric, points, trades, w, h]);
  const active =
    hover == null ? null : model?.rows.reduce((a, b) => (Math.abs(a.x - hover) < Math.abs(b.x - hover) ? a : b));
  const trade =
    hover == null
      ? null
      : model?.marks
          .filter((t) => Math.abs(t.x - hover) < 8)
          .sort((a, b) => Math.abs(a.x - hover) - Math.abs(b.x - hover))[0];
  return (
    <figure
      className="equity"
      ref={ref}
      onPointerMove={(e) => setHover(e.clientX - e.currentTarget.getBoundingClientRect().left)}
      onPointerLeave={() => setHover(undefined)}
      aria-label={metric + " over time"}
    >
      {model ? (
        (() => {
          const { path, x0, x1, baseline, marks, first, last, low, high, y } = model;
          const stop = Math.max(0, Math.min(1, baseline / h));
          return (
            <>
              <svg width="100%" height="100%" aria-hidden>
                <defs>
                  <linearGradient id={id + "line"} gradientUnits="userSpaceOnUse" x2="0" y2={h}>
                    <stop offset={stop} stopColor="var(--market-up)" />
                    <stop offset={stop} stopColor="var(--market-down)" />
                  </linearGradient>
                  {["up", "down"].map((side, i) => (
                    <linearGradient key={side} id={id + side} x2="0" y2="1">
                      <stop stopColor={"var(--market-" + side + ")"} stopOpacity={i ? 0.02 : 0.28} />
                      <stop offset="1" stopColor={"var(--market-" + side + ")"} stopOpacity={i ? 0.28 : 0.02} />
                    </linearGradient>
                  ))}
                  <clipPath id={id + "above"}>
                    <rect width={w} height={Math.max(0, baseline)} />
                  </clipPath>
                  <clipPath id={id + "below"}>
                    <rect y={baseline} width={w} height={Math.max(0, h - baseline)} />
                  </clipPath>
                </defs>
                {(low === high ? [0] : [1, 0.75, 0.5, 0.25, 0]).map((f) => {
                  const v = low + (high - low) * f;
                  return (
                    <g key={f}>
                      <path d={`M${x0} ${y(v)} H${x1}`} stroke="var(--color-border)" strokeDasharray="3 4" />
                      {w >= 500 && (
                        <text x={x0 - 8} y={y(v) + 4} textAnchor="end">
                          {money(v)}
                        </text>
                      )}
                    </g>
                  );
                })}
                {Array.from({ length: w < 500 ? 3 : 6 }, (_, i) => {
                  const f = i / (w < 500 ? 2 : 5),
                    at = first.time + f * (last.time - first.time);
                  return (
                    <text key={i} x={x0 + f * (x1 - x0)} y={h - 5} textAnchor={i ? "middle" : "start"}>
                      {last.time - first.time <= 86_400_000
                        ? localTime(at)
                        : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                    </text>
                  );
                })}
                {["up", "down"].map((side, i) => (
                  <path
                    key={side}
                    d={path + `L${x1},${baseline}H${x0}Z`}
                    fill={`url(#${id + side})`}
                    clipPath={`url(#${id + (i ? "below" : "above")})`}
                  />
                ))}
                <path d={path} fill="none" stroke={`url(#${id}line)`} strokeWidth={2.2} strokeLinejoin="round" />
                {marks.map((m, i) => (
                  <circle
                    key={i}
                    cx={m.x}
                    cy={m.y}
                    r={2.5}
                    fill={m.pnl < 0 ? "var(--market-down)" : "var(--market-up)"}
                  />
                ))}
                {active && (
                  <path
                    d={`M${active.x},0 V${h - 20} M${x0},${active.y} H${x1}`}
                    stroke="var(--color-text-secondary)"
                    strokeDasharray="3 3"
                  />
                )}
              </svg>
              {marks.map(
                (m, i) =>
                  m.visible && (
                    <figcaption key={i} className={"curve-coin " + tone(m.pnl)} style={{ left: m.x, top: m.y }}>
                      <Coin symbol={m.symbol} />
                      {m.showLabel && <small data-below={m.y < 32}>{signed(m.pnl)}</small>}
                    </figcaption>
                  ),
              )}
              <b
                className="curve-last"
                data-loss={y(last.value) > baseline}
                style={{ left: x1 + 9, top: y(last.value) }}
              >
                {label(last.value, metric)}
              </b>
              {active && (
                <figcaption
                  className="curve-tip"
                  style={{ left: Math.max(0, Math.min(w - 208, active.x > w / 2 ? active.x - 218 : active.x + 12)) }}
                >
                  {localDateTime(new Date(active.time).toISOString())}
                  <strong>
                    {metric} {label(active.value, metric)}
                  </strong>
                  {trade && (
                    <>
                      <b className={tone(trade.pnl)}>
                        {trade.symbol} {trade.side} {signed(trade.pnl, " USDT")}
                      </b>
                      {trade.at !== active.time && (
                        <small>Closed {localDateTime(new Date(trade.at).toISOString())}</small>
                      )}
                      {trade.entry && (
                        <small>
                          {money(trade.entry)} → {money(trade.exit)}
                        </small>
                      )}
                    </>
                  )}
                </figcaption>
              )}
            </>
          );
        })()
      ) : (
        <small>Waiting for comparable {metric.toLowerCase()} samples.</small>
      )}
    </figure>
  );
});

export function Portfolio({
  data,
  now,
  records,
  signIn,
}: {
  data: Dashboard | null;
  now: number;
  records?: AccountRecords;
  signIn: () => void;
}) {
  const sim = data?.authenticated === false;
  const [window, setWindow] = useState<WindowKey>("ALL");
  const [metric, setMetric] = useState<Metric>("Net P&L");
  const [expanded, expand] = useState(false);
  const test = useResource<Day[]>(sim ? "/api/backtest" : undefined);
  const history = useResource<PerformanceHistory>(
    data?.scope && data.connected[data.settings.environment]
      ? "/api/trading?view=performance&scope=" + data.scope + "&hours=" + windows[window]
      : undefined,
    60_000,
  );
  const balance = data?.snapshot?.balance;
  const observed = useMemo<EquitySample | undefined>(
    () =>
      balance?.capturedAt
        ? {
            at: balance.capturedAt,
            wallet: balance.wallet,
            equity: balance.equity,
            realized: balance.realized ?? null,
            unrealized: balance.unrealized ?? null,
          }
        : undefined,
    [balance],
  );
  const series = useMemo(
    () =>
      sim && test?.value?.length
        ? replayHistory(test.value, windows[window])
        : history?.value?.scope === data?.scope
          ? history?.value
          : undefined,
    [sim, test, history, window, data?.scope],
  );
  const p = useMemo(() => (series ? performance(series, records, observed) : undefined), [series, records, observed]);
  const total = p?.current?.["Net P&L"];
  const ledgerThrough = p?.last && records ? Math.min(records.end, p.last.at) : null;
  const stats = p?.stats;
  const summary = [
    ["Wallet balance", money(balance?.wallet ?? p?.last?.wallet)],
    ["Net ROI", signed(p?.current?.ROI, "%")],
    ["Win rate", stats?.winRate == null ? "—" : money(stats.winRate) + "%"],
    ["Trades", stats?.count ?? "—"],
    ["Best trade", signed(stats?.best)],
    ["Max drawdown", signed(p?.drawdown, "%")],
  ];
  const more = [
    ["Starting wallet", money(p?.first?.wallet)],
    ["Equity", money(balance?.equity ?? p?.last?.equity)],
    ["Available", money(balance?.available)],
    ["Realized P&L", signed(p?.realized)],
    ["Unrealized P&L", signed(balance?.unrealized)],
    ["Peak equity", money(p?.peak)],
    ["Winning", stats?.wins ?? "—"],
    ["Losing", stats?.losses ?? "—"],
    ["Breakeven", stats?.flat ?? "—"],
    ["Worst trade", signed(stats?.worst)],
    ["Trading fees", money(p?.fees)],
    ["Funding (net)", signed(p?.funding)],
    ["Bot uptime", data?.running && data.startedAt ? duration(now - data.startedAt) : "—"],
  ];
  const error = test?.failed || history?.failed;
  return (
    <section className="panel portfolio" id="portfolio">
      <HStack className="panel-heading" align="center" wrap="wrap" gap={3}>
        <h2>
          <Wallet size={16} />
          Portfolio
        </h2>
        {sim && (
          <a className="simulation" href="/backtest">
            <FlaskConical size={13} />
            Backtest · Simulation
          </a>
        )}
        <select aria-label="Portfolio metric" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
          {metrics.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <HStack gap={1} className="segments ranges">
          {(Object.keys(windows) as WindowKey[]).map((k) => (
            <button key={k} aria-pressed={window === k} onClick={() => setWindow(k)}>
              {k}
            </button>
          ))}
        </HStack>
      </HStack>
      <section className="portfolio-main">
        <VStack className="portfolio-values" gap={2} justify="center">
          <HStack align="center" justify="between">
            <strong>Total P&amp;L</strong>
            <button className="quiet" aria-expanded={expanded} onClick={() => expand(!expanded)}>
              All stats <ChevronDown size={13} />
            </button>
          </HStack>
          <output className={tone(total)}>
            {signed(total)} <small>USDT</small>
          </output>
          <dl>
            {summary.map(([k, v]) => (
              <section key={k}>
                <dt>{k}</dt>
                <dd
                  className={
                    String(v).startsWith("+") ? "trade-positive" : String(v).startsWith("-") ? "trade-negative" : ""
                  }
                >
                  {v}
                </dd>
              </section>
            ))}
          </dl>
        </VStack>
        {p && p.points.length > 1 ? (
          <EquityCurve points={p.points} trades={p.trades} metric={metric} />
        ) : (
          <VStack className="curve-empty" align="center" justify="center" gap={2}>
            {error
              ? sim
                ? "Backtest unavailable. Retrying…"
                : "History unavailable. Check the terminal migration and database."
              : sim
                ? "Loading the historical strategy simulation…"
                : !data
                  ? "Checking session…"
                  : !data.scope || !data.connected[data.settings.environment]
                    ? "Connect a Bybit account to track equity."
                    : "Waiting for two wallet samples from the worker."}
          </VStack>
        )}
      </section>
      {expanded && (
        <dl className="extra-stats">
          {more.map(([k, v]) => (
            <section key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </section>
          ))}
        </dl>
      )}
      <HStack align="center" justify="between" className="portfolio-note" gap={2}>
        <small>
          {sim ? "Simulated closed trades · Before fees and funding" : "USDT account · From first sample in range"}
          {p?.first &&
            p.last &&
            " · " +
              [p.first.at, p.last.at]
                .map((t) =>
                  new Date(t).toLocaleDateString("en-US", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    ...(!sim || (windows[window] && windows[window] <= 24)
                      ? ({ hour: "2-digit", minute: "2-digit" } as const)
                      : {}),
                  }),
                )
                .join(" – ")}
          {expanded && ledgerThrough && p?.fees != null && " · Fees through " + localTime(ledgerThrough)}
          {series?.truncated && " · Limited history"}
          {expanded &&
            !sim &&
            " · ROI uses opening equity. Drawdown excludes transfers. Fees require full ledger coverage. Trade counts cover synced markets."}
        </small>
        {sim && (
          <button className="quiet" onClick={signIn}>
            Sign in for account
          </button>
        )}
      </HStack>
    </section>
  );
}
