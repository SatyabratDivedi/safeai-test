import { createHash } from "node:crypto";
import { Bybit } from "./bybit.ts";
import type { OrderPlan } from "./risk.ts";
import { unseal, type Account, type Database } from "./store.ts";
import {
  symbols,
  type AnalysisContext,
  type ClosedPnl,
  type Decision,
  type Environment,
  type EquitySample,
  type PerformanceHistory,
  type Symbol,
  type WorkerEvent,
} from "./types.ts";

export function accountScope(environment: Environment, accountId: string) {
  return createHash("sha256")
    .update(environment + ":" + accountId)
    .digest("hex")
    .slice(0, 24);
}

export async function workerEvents(db: Database, environment: Environment, accountId: string): Promise<WorkerEvent[]> {
  const where = { environment, accountId };
  const rows = await db.signalEvent.findMany({ where, orderBy: { id: "desc" }, take: 150 });
  if (!rows.length) return [];
  const plans = await db.order.findMany({
    where: { ...where, candleClose: { gte: new Date(Math.min(...rows.map((r) => +r.candleClose))) } },
    select: { candleClose: true, symbol: true, plan: true },
  });
  return rows.map((row) => {
    const same = (r: { candleClose: Date; symbol: string }) =>
      r.symbol === row.symbol && +r.candleClose === +row.candleClose;
    const plan = plans.find(same)?.plan as OrderPlan | undefined;
    return {
      id: String(row.id),
      at: +row.capturedAt,
      candleClose: row.candleClose.toISOString(),
      symbol: row.symbol as Symbol,
      status: row.status,
      detail: row.detail,
      decision: row.decision as Decision | null,
      context: rows.find((r) => same(r) && r.context)?.context as AnalysisContext | undefined,
      plan: plan?.params
        ? {
            qty: plan.params.qty,
            sizingEntry: plan.sizingEntry,
            margin: plan.reservedMargin,
            risk: plan.estimatedRisk,
            rr: plan.rewardRisk,
            stop: Number(plan.params.stopLoss),
            target: Number(plan.params.takeProfit),
          }
        : undefined,
    };
  });
}

export async function performanceHistory(
  db: Database,
  environment: Environment,
  accountId: string,
  since: number,
): Promise<PerformanceHistory> {
  const where = { environment, accountId };
  const cutoff = new Date(since);
  const [samples, rows, cursors] = await Promise.all([
    // Bound the response for serverless hosts. For each chronological bucket preserve both
    // extrema and their order, so the worst peak-to-trough P&L move survives compaction.
    db.$queryRaw<EquitySample[]>`
      WITH series AS (
        SELECT captured_at, equity, wallet, realized, unrealized, realized + unrealized AS net,
          ntile(1500) OVER (ORDER BY bucket) AS segment
        FROM tradepilot.equity_samples
        WHERE environment=${environment} AND account_id=${accountId} AND captured_at >= ${cutoff}
      ), ranked AS (
        SELECT *, row_number() OVER (PARTITION BY segment ORDER BY captured_at) AS first_in_group,
          row_number() OVER (PARTITION BY segment ORDER BY captured_at DESC) AS last_in_group,
          row_number() OVER (PARTITION BY segment ORDER BY net, captured_at) AS trough,
          row_number() OVER (PARTITION BY segment ORDER BY net DESC NULLS LAST, captured_at) AS peak,
          row_number() OVER (PARTITION BY segment ORDER BY equity DESC, captured_at) AS highest,
          row_number() OVER (PARTITION BY segment ORDER BY equity, captured_at) AS lowest,
          row_number() OVER (PARTITION BY segment ORDER BY net NULLS FIRST) AS missing
        FROM series
      )
      SELECT (EXTRACT(EPOCH FROM captured_at)*1000)::float8 AS "at", equity, wallet, realized, unrealized
      FROM ranked WHERE 1 IN (first_in_group, last_in_group, trough, peak, highest, lowest)
        OR (missing=1 AND net IS NULL)
      ORDER BY captured_at`.catch(() => null),
    db.closedPnl.findMany({
      where: { ...where, closedAt: { gte: cutoff } },
      orderBy: { closedAt: "desc" },
      take: 5001,
      select: { orderId: true, symbol: true, quantity: true, pnl: true, closedAt: true, details: true },
    }),
    db.pnlSync.findMany({ where, select: { through: true, symbol: true } }),
  ]);
  return {
    scope: accountScope(environment, accountId),
    samples,
    closed: rows.slice(0, 5000).map((r) => ({ ...r, closedAt: r.closedAt.toISOString() }) as ClosedPnl),
    synced: symbols.every((s) => cursors.some((c) => c.symbol === s))
      ? Math.min(...cursors.map((c) => +c.through))
      : null,
    truncated: rows.length > 5000,
  };
}

export async function accountRecords(account: Account, open: boolean) {
  const exchange = new Bybit(account.environment, unseal(account));
  const end = Date.now(),
    start = end - 7 * 86_400_000 + 1;
  const [orders, transactions] = await Promise.all([
    exchange.accountOrders(open, start, end).catch(() => null),
    open ? null : exchange.transactions(start, end).catch(() => null),
  ]);
  return { scope: accountScope(account.environment, account.accountId), start, end, transactions, orders };
}
