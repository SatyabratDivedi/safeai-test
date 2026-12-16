"use client";

import { useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { Activity as Pulse, ChevronRight, Radar, Sparkles } from "lucide-react";
import type { ActivityEvent } from "../../lib/trading/events";
import { marketOverview } from "../../lib/trading/overview";
import { symbols, strategyIntervalMs, type Dashboard, type Symbol, type WorkerEvent } from "../../lib/trading/types";
import type { MarketStream } from "../../lib/trading/market-stream";
import type { useMarketOverview } from "./market-overview";
import { localDateTime, localTime, signed, money, quote, tone } from "./format";
import { TradeSetupCard } from "./trade-setup-card";
import { Modal } from "./controls";
import { Coin, Sparkline } from "./coin";
import { useFeed } from "./feeds";

type Overview = ReturnType<typeof useMarketOverview>;
type Common = {
  data: Dashboard | null;
  symbol: string;
  select: (s: string) => void;
  overview: Overview;
  live: boolean;
  now: number;
};

export function Activity({
  data,
  symbol,
  events,
  live,
  overview,
  select,
  signIn,
}: Common & { events: ActivityEvent[]; signIn: () => void }) {
  const [filter, change] = useState("All");
  const [all, showAll] = useState(false);
  const [detail, inspect] = useState<ActivityEvent>();
  const visible = events.filter(
    (e) => (all || !e.symbol || symbol === e.symbol) && (filter === "All" || e.group === filter),
  );
  return (
    <section className="panel activity" id="activity">
      <HStack className="panel-heading" align="center" gap={2}>
        <h2>
          <Sparkles size={16} />
          TradePilot AI
        </h2>
        <small className="subtle">Bot log</small>
        <small className={"push " + (live && data?.running ? "trade-positive" : "subtle")}>
          <i className="led" />
          {!data?.authenticated ? "Signed out" : !live ? "Worker offline" : data.running ? "Running" : "Paused"}
        </small>
      </HStack>
      {data?.authenticated ? (
        <>
          <HStack gap={1} className="segments log-filter">
            {["All", "Signals", "Trades", "Risk", "Errors"].map((f) => (
              <button key={f} aria-pressed={filter === f} onClick={() => change(f)}>
                {f}
              </button>
            ))}
            <button className="push" title="Toggle all markets" onClick={() => showAll(!all)}>
              {all ? "All pairs" : symbol.slice(0, -4)}
            </button>
          </HStack>
          <VStack className="log-list">
            {visible.map((e) => (
              <button key={e.id} onClick={() => inspect(e)} data-exit={e.pnl != null} className={tone(e.pnl)}>
                <time>{localTime(e.at)}</time>
                <b
                  className={
                    e.tag === "LONG"
                      ? "trade-positive"
                      : /ERROR|SHORT|REJECT/.test(e.tag)
                        ? "trade-negative"
                        : /RISK|SIGNAL|WAIT/.test(e.tag)
                          ? "trade-warning"
                          : ""
                  }
                >
                  {e.tag}
                </b>
                <small>
                  {e.symbol.slice(0, -4)} {e.pnl == null ? e.text : signed(e.pnl, " USDT")}
                </small>
              </button>
            ))}
            {!visible.length && <p className="empty">No matching worker events</p>}
          </VStack>
        </>
      ) : (
        <VStack className="public-log" gap={2}>
          <HStack gap={2} align="center">
            <Pulse size={14} />
            Public signals · 5m technical screen
          </HStack>
          {symbols.map((s) => {
            const m = overview.snapshot?.markets[s];
            return (
              <button key={s} onClick={() => select(s)}>
                <Coin symbol={s} />
                <strong>{s.slice(0, -4)}</strong>
                <small
                  className={m?.trend === "Bullish" ? "trade-positive" : m?.trend === "Bearish" ? "trade-negative" : ""}
                >
                  {m?.trend ?? "—"}
                </small>
                {m && <Sparkline candles={m.candles.slice(-48)} up={m.close >= m.candles.at(-48)!.open} />}
                <b>{m?.assessment ?? "—"}</b>
                <ChevronRight size={13} />
              </button>
            );
          })}
          <button className="quiet" onClick={signIn}>
            Sign in for Gemini decisions and bot logs <ChevronRight size={14} />
          </button>
        </VStack>
      )}
      {detail && (
        <Modal
          title={detail.tag + " · " + localDateTime(new Date(detail.at).toISOString())}
          busy={false}
          close={() => inspect(undefined)}
        >
          {detail.detail ? (
            <TradeSetupCard event={detail.detail} available={data?.snapshot?.balance?.available} />
          ) : (
            <VStack gap={2}>
              {detail.symbol} {detail.text}
              <b className={tone(detail.pnl)}>{signed(detail.pnl, " USDT")}</b>
            </VStack>
          )}
        </Modal>
      )}
    </section>
  );
}

export function Scanner({
  data,
  symbol,
  stream,
  select,
  overview,
  live,
  now,
  countdown,
  review,
}: Common & {
  stream: MarketStream;
  countdown: string;
  review: (e: WorkerEvent) => void;
}) {
  const { quotes, status } = useFeed(stream);
  const [expanded, expand] = useState<string>();
  return (
    <section className="panel scanner" id="bot">
      <HStack className="panel-heading" align="center" gap={2} wrap="wrap">
        <h2>
          <Radar size={16} />
          Market scanner
        </h2>
        <small>
          Strategy 1h + 4h · Trend 5m · RSI and volume {data?.authenticated ? "1h when evaluated, otherwise 5m" : "5m"}
        </small>
        <small className="push">Next evaluation {countdown}</small>
      </HStack>
      <section className="table-wrap">
        <table className="trade-table">
          <thead>
            <tr>
              {[
                "Market",
                "Price",
                "24h",
                "5m trend",
                "Status",
                "Gemini",
                "Confidence",
                "RSI",
                "Volume",
                "1h floor",
                "1h ceiling",
                "Last evaluation",
                "Setup / eligibility",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {symbols.map((s) => {
              const asset = data?.snapshot?.assets.find((a) => a.symbol === s);
              const event = currentEvent(data, s);
              const d = event?.decision,
                c = event?.context;
              const last = data?.events?.find((e) => e.symbol === s && e.status === "Decided");
              const m =
                data?.authenticated && data.settings.environment === "testnet"
                  ? asset && asset.candles.length >= 200
                    ? marketOverview(asset.candles)
                    : undefined
                  : overview.snapshot?.markets[s];
              const q = quotes[s];
              const change = q?.price24hPcnt ? +q.price24hPcnt * 100 : null;
              const state =
                status === "Stale" || status === "Reconnecting"
                  ? "Data stale"
                  : !q
                    ? "Waiting for quote"
                    : !data?.authenticated
                      ? "Public only"
                      : !live
                        ? "Worker offline"
                        : asset?.positions?.length
                          ? "Position active"
                          : !data.running
                            ? "Paused"
                            : !event
                              ? "Waiting for close"
                              : now - Date.parse(event.candleClose) > strategyIntervalMs + 120000
                                ? "Data stale"
                                : event.status === "Processing"
                                  ? "Analysing"
                                  : event.status === "Error"
                                    ? "Analysis failed"
                                    : event.status === "Skipped"
                                      ? /margin|risk|loss|limit|confidence|leverage|stop|volatility/.test(
                                          event.detail?.toLowerCase() ?? "",
                                        )
                                        ? "Risk blocked"
                                        : "Entry skipped"
                                      : event.status === "Hold"
                                        ? "Waiting for confirmation"
                                        : event.status === "Decided" && d?.action !== "HOLD"
                                          ? d?.action === "LONG"
                                            ? "Long opportunity"
                                            : "Short opportunity"
                                          : event.status;
              return (
                <tr key={s} aria-selected={s === symbol}>
                  <th>
                    <button onClick={() => select(s)}>
                      <Coin symbol={s} />
                      {s.slice(0, -4)}-PERP
                    </button>
                  </th>
                  <td>{quote(q?.lastPrice)}</td>
                  <td className={tone(change)}>{signed(change, "%")}</td>
                  <td>{m?.trend ?? "—"}</td>
                  <td>{state}</td>
                  <td>{d?.action ?? "—"}</td>
                  <td>{d ? d.confidence + "%" : "—"}</td>
                  <td title={c ? "1h worker" : "Public 5m"}>{money(c?.rsi ?? m?.rsi14)}</td>
                  <td>{money(c?.volumeRatio ?? m?.volumeRatio)}×</td>
                  <td>{money(c?.low)}</td>
                  <td>{money(c?.high)}</td>
                  <td>
                    {last
                      ? localDateTime(new Date(last.at).toISOString())
                      : event
                        ? localDateTime(event.candleClose)
                        : "—"}
                  </td>
                  <td>
                    <button
                      className="quiet"
                      aria-expanded={expanded === s}
                      onClick={() => expand(expanded === s ? undefined : s)}
                    >
                      {event?.detail ?? d?.reasoning ?? "View conditions"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <HStack gap={3} className="scanner-actions" align="center" wrap="wrap">
        {symbols.map((s) => (
          <button key={s} aria-expanded={expanded === s} onClick={() => expand(expanded === s ? undefined : s)}>
            {s.slice(0, -4)} setup <ChevronRight size={12} />
          </button>
        ))}
      </HStack>
      {expanded &&
        (() => {
          const event = currentEvent(data, expanded as Symbol);
          return event ? (
            <TradeSetupCard
              event={event}
              available={data?.snapshot?.balance?.available}
              trade={now - Date.parse(event.candleClose) < strategyIntervalMs ? () => review(event) : undefined}
            />
          ) : (
            <p className="empty">
              {data?.authenticated ? "No worker evaluation in this session." : "Sign in to inspect recorded decisions."}{" "}
              See Strategy for all entry conditions.
            </p>
          );
        })()}
    </section>
  );
}

function currentEvent(data: Dashboard | null, symbol: Symbol): WorkerEvent | undefined {
  const row = data?.currentSignals.find((e) => e.symbol === symbol);
  if (!row) return;
  return (
    data?.events?.find((e) => e.symbol === symbol && e.candleClose === row.candleClose && e.status === row.status) ?? {
      ...row,
      at: Date.parse(row.candleClose),
      id: row.candleClose + symbol,
    }
  );
}
