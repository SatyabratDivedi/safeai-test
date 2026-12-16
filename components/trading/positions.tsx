"use client";

import { useMemo, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download } from "lucide-react";
import type { AccountRecords, ClosedPnl, Dashboard, WorkerEvent } from "../../lib/trading/types";
import { roundTrip, uniqueCloses } from "../../lib/trading/performance";
import { duration, localDateTime, money, signed, tone } from "./format";
import { TradeSetupCard } from "./trade-setup-card";
import { Modal } from "./controls";
import { useResource } from "./feeds";

const tabs = [
  "Positions",
  "Open Orders",
  "Trade History",
  "Order History",
  "Transaction History",
  "AI Decisions",
  "Filled Entries",
] as const;
type Tab = (typeof tabs)[number];
type Cell = string | number | null | undefined;
type Row = { cells: Cell[]; event?: WorkerEvent; symbol?: string };
type Sheet = { headings: string[]; rows: Row[]; note?: string; failed?: boolean };
const stamp = (n: number) => new Date(n).toISOString();
const precise = (n?: number | null) => (n == null ? null : Number(n.toFixed(8)));

function sheet(
  tab: Tab,
  d: Dashboard,
  now: number,
  records?: AccountRecords,
  open?: AccountRecords,
  archive?: ClosedPnl[],
): Sheet {
  const orders = tab === "Open Orders" ? open?.orders : records?.orders;
  const events = [...(d.events ?? [])];
  for (const r of [...d.currentSignals, ...d.decisions]) {
    if (!events.some((e) => e.symbol === r.symbol && e.candleClose === r.candleClose && e.decision))
      events.push({ ...r, id: r.symbol + r.candleClose, at: Date.parse(r.candleClose) });
  }
  switch (tab) {
    case "Positions":
      return {
        headings: [
          "Symbol",
          "Direction",
          "Leverage",
          "Size",
          "Entry",
          "Mark",
          "Liquidation",
          "Margin",
          "Unrealized P&L",
          "ROE %",
          "TP",
          "SL",
          "Duration",
          "Breakeven",
          "Notional",
          "Est. margin ratio %",
          "Actions",
        ],
        failed:
          d.authenticated &&
          d.connected[d.settings.environment] &&
          (!d.snapshot || d.snapshot.assets.some((a) => a.positions === null)),
        rows:
          d.snapshot?.assets.flatMap(
            (a) =>
              a.positions?.map((p) => {
                const margin = p.initialMargin;
                const lastTrade = records?.transactions
                  ?.filter((e) => e.symbol === a.symbol && e.type === "TRADE" && e.category === "linear")
                  .sort((x, y) => y.at - x.at)[0];
                const openedAt =
                  lastTrade &&
                  lastTrade.qty === p.size &&
                  lastTrade.price === p.entry &&
                  lastTrade.size === (p.side === "Long" ? p.size : -p.size) &&
                  lastTrade.side === (p.side === "Long" ? "Buy" : "Sell")
                    ? lastTrade.at
                    : p.openedAt;
                const collateral = (margin ?? 0) + p.unrealizedPnl;
                const ratio =
                  d.snapshot?.balance?.available != null && margin && collateral > 0 && p.maintenanceMargin
                    ? (p.maintenanceMargin / collateral) * 100
                    : null;
                return {
                  symbol: a.symbol,
                  cells: [
                    a.symbol,
                    p.side,
                    p.leverage,
                    p.size,
                    p.entry,
                    p.markPrice ?? a.ticker?.mark,
                    p.liquidationPrice,
                    precise(margin),
                    precise(p.unrealizedPnl),
                    margin ? precise((p.unrealizedPnl / margin) * 100) : null,
                    p.takeProfit,
                    p.stopLoss,
                    openedAt ? duration(now - openedAt) : null,
                    p.breakEvenPrice,
                    precise(p.entry * p.size),
                    precise(ratio),
                    "View chart",
                  ],
                };
              }) ?? [],
          ) ?? [],
      };
    case "Trade History":
      // The ledger covers only the recent window. Do not rescan it for years of older closes.
      const tradeIds = new Set(records?.transactions?.filter((t) => t.type === "TRADE").map((t) => t.orderId));
      const ordersById = new Map(records?.orders?.filter((o) => o.filled > 0).map((o) => [o.id, o]));
      return {
        headings: [
          "Symbol",
          "Entry time",
          "Exit time",
          "Entry",
          "Exit",
          "Direction",
          "Quantity",
          "Trading fees",
          "Funding",
          "Net P&L",
          "Return %¹",
          "Exit reason",
          "AI decision",
          "Order ID",
        ],
        note: "¹ Net closed P&L / entry notional · Matched, single-fill round trips only for entry time, funding and AI.",
        rows: uniqueCloses([...(archive ?? []), ...d.pnl]).map((t) => {
          const m = tradeIds.has(t.orderId) ? roundTrip(t, records, d.decisions) : undefined;
          const e = t.details;
          const order = ordersById.get(t.orderId);
          return {
            cells: [
              t.symbol,
              m ? stamp(m.at) : null,
              t.closedAt,
              e?.entry,
              e?.exit,
              e?.side,
              t.quantity,
              precise(e?.fees),
              precise(m?.funding),
              t.pnl,
              e?.entry ? precise((t.pnl * 100) / (e.entry * t.quantity)) : null,
              order?.symbol === t.symbol && order.trigger && order.trigger !== "UNKNOWN" ? order.trigger : e?.reason,
              m?.decision?.action,
              t.orderId,
            ],
          };
        }),
      };
    case "Open Orders":
    case "Order History":
      return {
        headings: [
          "Symbol",
          "Created",
          "Direction",
          "Type",
          "Status",
          "Size",
          "Filled",
          "Price",
          "Average",
          "Trigger",
          "Reduce only",
          "Order ID",
        ],
        rows:
          orders?.map((o) => ({
            cells: [
              o.symbol,
              stamp(o.at),
              o.side,
              o.type,
              o.status,
              o.quantity,
              o.filled,
              o.price,
              o.average,
              o.trigger,
              o.reduceOnly ? "Yes" : "No",
              o.id,
            ],
          })) ?? [],
        failed: orders === null,
        note: tab === "Order History" ? "Bybit · Last 7 days" : "Bybit · Open USDT orders",
      };
    case "Transaction History":
      return {
        headings: [
          "Time",
          "Market",
          "Type",
          "Side",
          "Quantity",
          "Price",
          "Trading fee",
          "Funding",
          "Change",
          "Order ID",
        ],
        rows:
          records?.transactions?.map((e) => ({
            cells: [stamp(e.at), e.symbol, e.type, e.side, e.qty, e.price, e.fee, e.funding, e.change, e.orderId],
          })) ?? [],
        failed: records?.transactions === null,
        note: "Bybit · USDT · Last 7 days · Change includes fees and funding",
      };
    case "AI Decisions":
    case "Filled Entries": {
      const seen = new Set<string>();
      return {
        headings: [
          "Symbol",
          "Candle close",
          "Signal",
          "Confidence %",
          "Entry",
          "TP",
          "SL",
          "Execution",
          "Filled",
          "Average",
          "Reason",
          "Actions",
        ],
        rows: events
          .filter((e) => {
            const key = e.symbol + e.candleClose;
            if (
              seen.has(key) ||
              !e.decision ||
              (tab === "Filled Entries" &&
                !d.decisions.some(
                  (f) => f.symbol === e.symbol && f.candleClose === e.candleClose && Number(f.filledQuantity) > 0,
                ))
            )
              return false;
            seen.add(key);
            return true;
          })
          .map((event) => {
            const fill = d.decisions.find((f) => f.symbol === event.symbol && f.candleClose === event.candleClose);
            const ai = event.decision!;
            return {
              event,
              cells: [
                event.symbol,
                event.candleClose,
                ai.action,
                ai.confidence,
                ai.action === "HOLD" ? null : ai.entry_price,
                ai.take_profit,
                ai.stop_loss,
                fill?.orderStatus ?? event.status,
                fill?.filledQuantity,
                fill?.average,
                event.detail ?? ai.reasoning,
                "Inspect",
              ],
            };
          }),
      };
    }
  }
}

function download(tab: string, headers: string[], rows: Row[]) {
  const escape = (v: Cell) => {
    const text = String(v ?? "");
    const safe = typeof v === "string" && /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csv = [headers, ...rows.map((r) => r.cells)]
    .map((line) =>
      line
        .filter((_, i) => headers[i] !== "Actions")
        .map(escape)
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "TradePilot-" + tab + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PositionsTable({
  data,
  records,
  now,
  select,
  signIn,
  failed,
}: {
  data: Dashboard | null;
  records?: AccountRecords;
  now: number;
  select: (s: string) => void;
  signIn: () => void;
  failed: boolean;
}) {
  const [tab, setTab] = useState<Tab>("Positions");
  const [sort, setSort] = useState({ index: -1, desc: false });
  const [page, setPage] = useState(0);
  const [query, filter] = useState("");
  const [inspect, setInspect] = useState<WorkerEvent>();
  const connected = data?.scope && data.connected[data.settings.environment];
  const open = useResource<AccountRecords>(
    tab === "Open Orders" && connected ? "/api/trading?view=open&scope=" + data.scope : undefined,
    12_000,
  );
  const archive = useResource<{ closed: ClosedPnl[] }>(
    tab === "Trade History" && connected ? "/api/trading?view=closes&scope=" + data.scope : undefined,
    60_000,
  );
  const clock = tab === "Positions" ? now : 0;
  const {
    headings,
    rows,
    note,
    failed: missing,
  }: Sheet = useMemo(
    () => (data ? sheet(tab, data, clock, records, open?.value, archive?.value?.closed) : { headings: [], rows: [] }),
    [tab, data, clock, records, open, archive],
  );
  const filtered = rows.filter((r) => r.cells.join(" ").toLowerCase().includes(query.toLowerCase()));
  if (sort.index >= 0)
    filtered.sort((a, b) => {
      const x = a.cells[sort.index],
        y = b.cells[sort.index];
      return (
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true })) * (sort.desc ? -1 : 1)
      );
    });
  const pages = Math.max(1, Math.ceil(filtered.length / 10)),
    current = Math.min(page, pages - 1);
  const error =
    missing || open?.failed || archive?.failed || (failed && ["Order History", "Transaction History"].includes(tab));
  const loading =
    connected &&
    ((tab === "Open Orders" && !open) ||
      (tab === "Trade History" && !archive) ||
      (["Order History", "Transaction History"].includes(tab) && !records && !failed));
  return (
    <section className="panel ledger" id="orders">
      <HStack align="center" gap={3} className="panel-heading" wrap="wrap">
        <HStack gap={4} className="ledger-tabs">
          {tabs.map((t) => (
            <button
              key={t}
              className="underline"
              aria-pressed={t === tab}
              onClick={() => {
                setTab(t);
                setSort({ index: -1, desc: false });
                filter("");
                setPage(0);
              }}
            >
              {t}
              {t === tab && data?.authenticated && !error && !loading ? " (" + rows.length + ")" : ""}
            </button>
          ))}
        </HStack>
        <HStack gap={2} className="push" align="center">
          <input
            type="search"
            aria-label="Filter rows"
            placeholder="Filter rows"
            value={query}
            onChange={(e) => {
              filter(e.target.value);
              setPage(0);
            }}
          />
          <button className="tool" disabled={!filtered.length} onClick={() => download(tab, headings, filtered)}>
            <Download size={14} />
            CSV
          </button>
        </HStack>
      </HStack>
      <section className="table-wrap">
        <table className="trade-table">
          <thead>
            <tr>
              {headings.map((h, i) => (
                <th key={h}>
                  {h === "Actions" ? (
                    h
                  ) : (
                    <button onClick={() => setSort({ index: i, desc: sort.index === i && !sort.desc })}>
                      {h}
                      {sort.index === i && (sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(current * 10, current * 10 + 10).map((r, i) => (
              <tr key={i}>
                {r.cells.map((v, j) => {
                  const kind = headings[j];
                  return (
                    <td
                      key={j}
                      className={/P&L|ROE|Return|Change|Funding/.test(kind) ? tone(Number(v)) : ""}
                      title={String(v ?? "")}
                    >
                      {kind === "Actions" ? (
                        <button className="quiet" onClick={() => (r.event ? setInspect(r.event) : select(r.symbol!))}>
                          {v}
                        </button>
                      ) : typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? (
                        localDateTime(v)
                      ) : v == null || v === "" ? (
                        "—"
                      ) : typeof v === "number" && /P&L|ROE|Return/.test(kind) ? (
                        signed(v)
                      ) : (
                        v
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {error && <p className="empty trade-warning">Some exchange records are unavailable.</p>}
      {!filtered.length && !error && (
        <p className="empty">
          {!data?.authenticated ? (
            <button onClick={signIn}>Sign in to view {tab.toLowerCase()}</button>
          ) : !connected ? (
            "No account connected"
          ) : loading ? (
            "Loading exchange records…"
          ) : (
            "No matching " + tab.toLowerCase()
          )}
        </p>
      )}
      <HStack className="paging" align="center" gap={2}>
        <small>{note}</small>
        <button
          className="tool push"
          disabled={!current}
          aria-label="Previous page"
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={14} />
        </button>
        {current + 1} / {pages}
        <button
          className="tool"
          aria-label="Next page"
          disabled={current + 1 >= pages}
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight size={14} />
        </button>
      </HStack>
      {inspect && (
        <Modal title="Decision context" busy={false} close={() => setInspect(undefined)}>
          <TradeSetupCard event={inspect} />
        </Modal>
      )}
    </section>
  );
}
