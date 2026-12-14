"use client";

import { useState } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ListFilter, ScanLine } from "lucide-react";
import type { ClosedPnl, Evaluation, Signal } from "../../lib/trading/types";
import { localDateTime, money, signed } from "./format";
import { TradeSetupCard } from "./trade-setup-card";

const tabs = { current: "Current signals", fills: "Filled entries", pnl: "Closed PnL" } as const;
type Tab = keyof typeof tabs;

export function Activity({ currentSignals, decisions, pnl, running }: {
  currentSignals: Signal[]; decisions: Evaluation[]; pnl: ClosedPnl[]; running: boolean;
}) {
  const [tab, setTab] = useState<Tab>("current");
  const [signal, setSignal] = useState("all");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const filledEntries = signal === "all" ? decisions : decisions.filter((row) => row.decision?.action === signal);
  const visible = tab === "current" ? currentSignals : filledEntries;
  const emptyMessage = {
    current: running ? "Waiting for the next five-minute candle close." : "Start the bot to see current signals.",
    fills: signal === "all" ? "Entries appear here after Bybit confirms a fill." : "No filled entries match this signal.",
    pnl: "Closed PnL appears here when Bybit reports a closed position.",
  }[tab];

  return (
    <VStack as="section" id="activity" gap={3} aria-labelledby="activity-heading">
      <HStack align="center" justify="between" wrap="wrap" gap={3}>
        <Heading level={2} id="activity-heading" className="trade-section-title">Activity</Heading>
        <HStack className="trade-tabs" gap={1} wrap="wrap">
          {(Object.keys(tabs) as Tab[]).map((key) => (
            <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{tabs[key]}</button>
          ))}
        </HStack>
      </HStack>
      <section className="trade-table-panel" aria-label={tabs[tab]}>
        {tab === "fills" && <HStack className="trade-table-toolbar" gap={3} justify="between" align="center" wrap="wrap">
          <Text color="secondary" type="supporting">{filledEntries.length} filled {filledEntries.length === 1 ? "entry" : "entries"}</Text>
          <label className="trade-filter">
            <ListFilter size={15} aria-hidden />
            <select aria-label="Filter by signal" value={signal} onChange={(event) => setSignal(event.target.value)}>
              <option value="all">All signals</option><option value="LONG">Long</option>
              <option value="SHORT">Short</option>
            </select>
          </label>
        </HStack>}
        <section className="trade-table-scroll" aria-label={`${tabs[tab]} table`} tabIndex={0}>
          {tab !== "pnl" ? (
            <table className="trade-table">
              <thead><tr>{["Candle close", "Market", "Signal", "Confidence", "Entry", "Take profit", "Stop loss", "Reasoning / status"]
                .map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{visible.flatMap((row) => {
                const d = row.decision;
                const key = row.candleClose + row.symbol;
                const isExpanded = expandedKey === key;
                const rows = [
                  <tr key={key}>
                    <td><time dateTime={row.candleClose}>{localDateTime(row.candleClose)}</time></td>
                    <th scope="row">{row.symbol}</th>
                    <td><Text className={`trade-pill ${d?.action === "LONG" ? "trade-positive" : d?.action === "SHORT" ? "trade-negative" : ""}`}>
                      {d?.action ?? (row.status === "Processing" ? "Processing…" : "—")}</Text></td>
                    <td>{d ? `${d.confidence}%` : "—"}</td>
                    <td>{money(d?.entry_price)}</td><td>{money(d?.take_profit)}</td><td>{money(d?.stop_loss)}</td>
                    <td className="trade-reason">
                      {d?.reasoning && <p>{d.reasoning}</p>}
                      {row.status !== "Processing" &&
                        <small>{row.status}{row.detail && row.status !== "Hold" ? ` · ${row.detail}` : ""}</small>}
                      {d && d.action !== "HOLD" && (
                        <button
                          type="button"
                          className="trade-view-setup-btn"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedKey(isExpanded ? null : key)}
                        >
                          {isExpanded ? "Hide setup card" : "View setup card"}
                        </button>
                      )}
                    </td>
                  </tr>,
                ];
                if (isExpanded && d) {
                  rows.push(
                    <tr key={`${key}-setup`}>
                      <td colSpan={8} style={{ padding: "var(--spacing-3)", background: "var(--color-background-body)" }}>
                        <TradeSetupCard decision={d} symbol={row.symbol} />
                      </td>
                    </tr>
                  );
                }
                return rows;
              })}</tbody>
            </table>
          ) : (
            <table className="trade-table trade-pnl-table">
              <thead><tr>{["Closed at", "Market", "Quantity", "Realized PnL (USDT)", "Bybit order ID"]
                .map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{pnl.map((row) => <tr key={row.symbol + row.orderId}>
                <td><time dateTime={row.closedAt}>{localDateTime(row.closedAt)}</time></td>
                <th scope="row">{row.symbol}</th><td>{row.quantity}</td>
                <td className={row.pnl >= 0 ? "trade-positive" : "trade-negative"}>{signed(row.pnl)}</td>
                <td>{row.orderId}</td>
              </tr>)}</tbody>
            </table>
          )}
        </section>
        {(tab === "pnl" ? !pnl.length : !visible.length) && (
          <VStack className="trade-table-empty" gap={2} align="center">
            <ScanLine size={21} aria-hidden />
            <Text color="secondary">{emptyMessage}</Text>
          </VStack>
        )}
      </section>
    </VStack>
  );
}
