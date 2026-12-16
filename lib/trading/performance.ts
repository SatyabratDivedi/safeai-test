import { initialCapital, type Day } from "./backtest.ts";
import type { AccountRecords, ClosedPnl, EquitySample, Evaluation, LedgerEntry, PerformanceHistory } from "./types.ts";

export const windows = { "1H": 1, "6H": 6, "24H": 24, "7D": 168, "30D": 720, ALL: 0 };
export type WindowKey = keyof typeof windows;
export const metrics = ["Equity", "Net P&L", "ROI", "Drawdown"] as const;
export type Metric = (typeof metrics)[number];
export type Point = {
  at: number;
  Equity: number;
  "Net P&L": number | null;
  ROI: number | null;
  Drawdown: number | null;
};
export type Trade = {
  at: number;
  symbol: string;
  pnl: number;
  side?: string | null;
  entry?: number | null;
  exit?: number | null;
};

export function uniqueCloses(rows: ClosedPnl[]) {
  const map = new Map<string, ClosedPnl>();
  for (const r of rows) {
    const key = r.symbol + ":" + r.orderId;
    if (!map.has(key) || Date.parse(map.get(key)!.closedAt) < Date.parse(r.closedAt)) map.set(key, r);
  }
  return [...map.values()].sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
}

export function replayHistory(days: Day[], hours: number): PerformanceHistory {
  const end = Date.parse(days.at(-1)!.date) + 86_400_000;
  const start = hours ? Math.max(Date.parse(days[0].date), end - hours * 3_600_000) : Date.parse(days[0].date);
  const trades = days.flatMap((day) => day.trades).sort((a, b) => a.closedAt - b.closedAt);
  const closed: ClosedPnl[] = [];
  const series = new Map<number, number>();
  let cash = initialCapital * 100;
  series.set(start, cash);
  for (const [i, t] of trades.entries()) {
    cash += t.pnl;
    series.set(Math.max(start, t.closedAt), cash);
    if (t.closedAt > start)
      closed.push({
        symbol: t.symbol,
        orderId: String(i),
        pnl: t.pnl / 100,
        closedAt: new Date(t.closedAt).toISOString(),
        quantity: t.quantity,
        details: { side: t.side, entry: t.entry, exit: t.exit, fees: null, reason: t.outcome },
      });
  }
  series.set(end, cash);
  for (const day of days) {
    const at = Date.parse(day.date) + 86_400_000;
    if (at > start) series.set(at, day.balance);
  }
  return {
    scope: "simulation",
    closed,
    synced: end,
    truncated: false,
    samples: [...series]
      .sort(([a], [b]) => a - b)
      .map(([at, value]) => ({
        at,
        wallet: value / 100,
        equity: value / 100,
        realized: value / 100 - initialCapital,
        unrealized: 0,
      })),
  };
}

function totals(entries: LedgerEntry[], key: "fee" | "funding") {
  if (entries.some((e) => e[key] == null && e.type === (key === "fee" ? "TRADE" : "SETTLEMENT"))) return null;
  return entries.reduce((n, e) => n + (e[key] ?? 0), 0);
}

export function performance(history: PerformanceHistory, records?: AccountRecords, live?: EquitySample) {
  const samples = [...(history.samples ?? [])];
  if (live && (!samples.length || samples.at(-1)!.at < live.at)) samples.push(live);
  const first = samples[0],
    last = samples.at(-1);
  const enough = samples.length >= 2 && !history.truncated;
  // Use changes in the exchange's P&L counters, never wallet deltas. Transfers do not earn a return.
  const valid = enough && samples.every((s) => s.realized != null && s.unrealized != null);
  let peak = first?.equity,
    worst = 0;
  const points = samples.map((s): Point => {
    const pnl = valid ? s.realized! - first.realized! + (s.unrealized! - first.unrealized!) : null;
    const adjusted = first.equity + (pnl ?? 0);
    peak = Math.max(peak, adjusted);
    const drawdown = valid && peak > 0 ? (100 * (adjusted - peak)) / peak : null;
    worst = Math.min(worst, drawdown ?? 0);
    return {
      at: s.at,
      Equity: s.equity,
      "Net P&L": pnl,
      ROI: pnl != null && first.equity > 0 ? (pnl / first.equity) * 100 : null,
      Drawdown: drawdown,
    };
  });
  const trades: Trade[] = last
    ? uniqueCloses(history.closed)
        .filter((c) => Date.parse(c.closedAt) > first.at && Date.parse(c.closedAt) <= last.at)
        .map((c) => ({ at: Date.parse(c.closedAt), symbol: c.symbol, pnl: c.pnl, ...c.details }))
    : [];
  const complete = enough && last && history.synced != null && history.synced >= last.at - 120_000;
  const wins = trades.filter((t) => t.pnl > 0).length;
  const losses = trades.filter((t) => t.pnl < 0).length;
  const amounts = trades.map((t) => t.pnl);
  const ledger =
    enough &&
    records?.scope === history.scope &&
    records.start <= first.at &&
    records.end > first.at &&
    records.end >= last!.at - 90_000
      ? records.transactions?.filter(
          (e) => e.category === "linear" && e.at > first.at && e.at <= Math.min(records.end, last!.at),
        )
      : undefined;
  return {
    points,
    trades,
    first: enough ? first : undefined,
    last,
    current: points.at(-1),
    realized: valid ? last!.realized! - first.realized! : null,
    drawdown: valid && first.equity > 0 ? worst : null,
    peak: enough ? samples.reduce((n, s) => Math.max(n, s.equity), first.equity) : null,
    fees: ledger ? totals(ledger, "fee") : null,
    funding: ledger ? totals(ledger, "funding") : null,
    stats: complete
      ? {
          count: trades.length,
          wins,
          losses,
          flat: trades.length - wins - losses,
          winRate: trades.length ? (wins * 100) / trades.length : null,
          best: trades.length ? Math.max(...amounts) : null,
          worst: trades.length ? Math.min(...amounts) : null,
        }
      : null,
  };
}

// Link an exit to an entry only when the ledger proves a single, flat-to-flat round trip.
export function roundTrip(row: ClosedPnl, records: AccountRecords | undefined, decisions: Evaluation[]) {
  const ledger =
    records?.transactions
      ?.filter((e) => e.symbol === row.symbol && e.category === "linear")
      .sort((a, b) => a.at - b.at) ?? [];
  const trades = ledger.filter((t) => t.type === "TRADE");
  const i = trades.findIndex((t) => t.orderId === row.orderId);
  const close = trades[i],
    open = trades[i - 1];
  if (
    !open ||
    !close ||
    open.at >= close.at ||
    close.size !== 0 ||
    open.size == null ||
    Math.abs(open.size) !== row.quantity ||
    open.qty !== row.quantity ||
    close.qty !== row.quantity ||
    open.side === close.side ||
    close.side !== (row.details?.side === "Long" ? "Sell" : "Buy") ||
    trades.some((t) => t !== open && t !== close && (t.at === open.at || t.at === close.at))
  )
    return;
  const funding = totals(
    ledger.filter((t) => t.at > open.at && t.at <= close.at && t.type === "SETTLEMENT"),
    "funding",
  );
  return { at: open.at, funding, decision: decisions.find((d) => d.orderId === open.orderId)?.decision };
}
