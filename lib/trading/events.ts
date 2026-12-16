import type { AccountRecords, Dashboard, WorkerEvent } from "./types.ts";
import { uniqueCloses } from "./performance.ts";

export function category(row: WorkerEvent) {
  switch (row.status) {
    case "Processing":
      return "SCAN";
    case "Decided":
      return row.decision?.action === "HOLD" ? "ANALYSIS" : "SIGNAL";
    case "Skipped":
      return /margin|risk|loss|limits|volatility|leverage|confidence|stop distance|blocked/i.test(row.detail ?? "")
        ? "RISK BLOCKED"
        : "WAIT";
    case "Rejected":
    case "Unfilled":
      return "REJECTED";
    case "Error":
      return "ERROR";
    case "Hold":
      return "HOLD";
    case "Staged":
      return "CONFIRMED";
    case "Submitted":
    case "Unconfirmed":
    case "Working":
      return "ORDER PENDING";
    case "Executed":
      return "FILLED";
    case "Partially filled":
      return "PARTIAL FILL";
    default:
      return row.status.toUpperCase();
  }
}

export type ActivityEvent = {
  id: string;
  at: number;
  symbol: string;
  tag: string;
  text: string;
  group: "Signals" | "Trades" | "Risk" | "Errors";
  detail?: WorkerEvent;
  pnl?: number;
};

export function activity(data: Dashboard, records?: AccountRecords) {
  const history = [...(data.events ?? [])];
  for (const signal of data.currentSignals) {
    if (
      !history.some(
        (r) => r.symbol === signal.symbol && r.candleClose === signal.candleClose && r.status === signal.status,
      )
    )
      history.push({
        ...signal,
        id: signal.candleClose + signal.symbol + signal.status,
        at: Date.parse(signal.candleClose),
      });
  }
  const events: ActivityEvent[] = history.map((row) => {
    const fill =
      row.status === "Executed"
        ? data.decisions.find(
            (f) => f.symbol === row.symbol && f.candleClose === row.candleClose && Number(f.filledQuantity) > 0,
          )
        : undefined;
    // A final IOC cancellation can still carry a positive, partial execution.
    const tag = fill?.orderStatus && fill.orderStatus !== "Filled" ? "PARTIAL FILL" : category(row);
    return {
      id: "event" + row.id,
      at: row.at,
      tag,
      symbol: row.symbol,
      detail: row,
      text: row.detail || row.decision?.reasoning || (tag === "SCAN" ? "Evaluating the hourly close" : row.status),
      group:
        tag === "ERROR"
          ? "Errors"
          : tag === "RISK BLOCKED"
            ? "Risk"
            : /FILL|PENDING|REJECTED|CONFIRMED/.test(tag)
              ? "Trades"
              : "Signals",
    };
  });
  for (const fill of data.decisions) {
    if (!fill.decision || !(Number(fill.filledQuantity) > 0) || !fill.confirmedAt) continue;
    const detail = history.find((e) => e.symbol === fill.symbol && e.candleClose === fill.candleClose);
    const id = fill.orderId ?? fill.symbol + fill.candleClose;
    events.push({
      id: "entry" + id,
      at: fill.confirmedAt,
      symbol: fill.symbol,
      tag: fill.decision.action,
      text: "Entry fill · " + fill.filledQuantity + (fill.average ? " @ " + fill.average : ""),
      group: "Trades",
      detail: { ...detail, ...fill, id, at: fill.confirmedAt },
    });
  }
  for (const trade of uniqueCloses(data.pnl)) {
    const order =
      records?.scope === data.scope
        ? records?.orders?.find((o) => o.id === trade.orderId && o.symbol === trade.symbol && o.filled > 0)
        : undefined;
    const tag = /TakeProfit/.test(order?.trigger ?? "")
      ? "TAKE PROFIT"
      : /StopLoss/.test(order?.trigger ?? "")
        ? "STOP LOSS"
        : "EXIT";
    events.push({
      id: "close" + trade.symbol + trade.orderId,
      at: Date.parse(trade.closedAt),
      symbol: trade.symbol,
      tag,
      pnl: trade.pnl,
      text: "Closed " + trade.quantity + " · " + trade.orderId,
      group: "Trades",
    });
  }
  return events.sort((a, b) => b.at - a.at).slice(0, 180);
}
