import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Prisma } from "../generated/prisma/client.ts";
import { tradingDatabase } from "./database.ts";
import type { OrderPlan } from "./risk.ts";
import type { ClosedPnl, Credentials, DashboardSnapshot, Decision, Environment, Evaluation, Settings, Signal, Symbol } from "./types.ts";

export type Database = Prisma.TransactionClient;

function client() {
  return tradingDatabase().client;
}

export function transaction<T>(work: (db: Database) => Promise<T>) {
  return client().$transaction(work, { maxWait: 4_000, timeout: 20_000 });
}

export type Bot = Settings & { running: boolean; generation: number; startedAt: Date | null; workerAt: Date | null };
export type Account = { environment: Environment; accountId: string; sealed: string; canTrade: boolean };

export async function bot(db: Database = client(), lock = false): Promise<Bot> {
  const row = lock
    ? (await db.$queryRaw<Bot[]>`SELECT environment, leverage, risk_percent AS "riskPercent",
        min_confidence AS "minConfidence", order_type AS "orderType", running, generation,
        started_at AS "startedAt", worker_at AS "workerAt" FROM tradepilot.bot WHERE singleton FOR UPDATE`)[0]
    : await db.bot.findUnique({ where: { singleton: true }, omit: { singleton: true } });
  if (!row) throw new Error("Trading database migration is required.");
  return row as Bot;
}

export async function accounts(db: Database = client()): Promise<Account[]> {
  return await db.credential.findMany() as Account[];
}

function encryptionKey() {
  const key = Buffer.from(process.env.TRADING_ENCRYPTION_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("TRADING_ENCRYPTION_KEY must be 32 bytes encoded as base64.");
  return key;
}

export function encryptionConfigured() {
  try {
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}

export function seal(credentials: Credentials, environment: Environment, accountId: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(`${environment}:${accountId}`));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials)), cipher.final()]);
  return [nonce, cipher.getAuthTag(), encrypted].map((value) => value.toString("base64")).join(".");
}

export function unseal(account: Account): Credentials {
  const [nonce, tag, encrypted] = account.sealed.split(".").map((value) => Buffer.from(value, "base64"));
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(`${account.environment}:${account.accountId}`));
  cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(encrypted), cipher.final()]).toString("utf8"));
}

export async function saveAccount(db: Database, account: Account) {
  const { environment, ...details } = account;
  await db.credential.upsert({ where: { environment }, create: account, update: details });
}

export async function saveSettings(db: Database, settings: Settings) {
  const { environment, leverage, riskPercent, minConfidence, orderType } = settings;
  await db.bot.update({
    where: { singleton: true },
    data: { environment, leverage, riskPercent, minConfidence, orderType,
      generation: { increment: 1 }, running: false, startedAt: null },
  });
}

export async function setRunning(db: Database, running: boolean) {
  await db.$executeRaw`UPDATE tradepilot.bot SET running=${running}, generation=generation+1,
    started_at=CASE WHEN ${running} THEN clock_timestamp() ELSE NULL END
    WHERE singleton AND (NOT ${running} OR running IS DISTINCT FROM ${running})`;
}

export async function heartbeat(db: Database) {
  await db.$executeRaw`UPDATE tradepilot.bot SET worker_at=clock_timestamp() WHERE singleton`;
}

export async function saveSnapshot(db: Database, environment: Environment, accountId: string, snapshot: DashboardSnapshot) {
  await db.$executeRaw`INSERT INTO tradepilot.snapshots (environment, account_id, captured_at, data)
    VALUES (${environment}, ${accountId}, ${new Date(snapshot.updatedAt)}, ${JSON.stringify(snapshot)}::jsonb)
    ON CONFLICT (environment,account_id) DO UPDATE SET captured_at=excluded.captured_at, data=excluded.data
    WHERE tradepilot.snapshots.captured_at <= excluded.captured_at`;
}

export async function dashboardHistory(environment: Environment, accountId: string, generation: number) {
  const db = client();
  const [snapshot, currentSignals, decisions, pnl] = await Promise.all([
    db.snapshot.findUnique({ where: { environment_accountId: { environment, accountId } }, select: { data: true } }),
    db.currentSignal.findMany({
      where: { environment, accountId, generation },
      select: { symbol: true, candleClose: true, decision: true, status: true, detail: true },
      orderBy: { symbol: "asc" },
    }),
    db.$queryRaw<(Omit<Evaluation, "candleClose"> & { candleClose: Date })[]>`
      SELECT e.symbol, e.candle_close AS "candleClose", e.decision, e.status, e.detail,
        o.order_id AS "orderId", o.avg_price AS "average", (EXTRACT(EPOCH FROM o.updated_at)*1000)::float8 AS "confirmedAt",
        o.status AS "orderStatus", o.filled_quantity AS "filledQuantity"
      FROM tradepilot.evaluations e JOIN tradepilot.orders o USING (environment, account_id, candle_close, symbol)
      WHERE o.environment=${environment} AND o.account_id=${accountId}
        AND (e.status='Executed' OR NULLIF(o.filled_quantity, '')::numeric > 0)
      ORDER BY e.candle_close DESC, e.symbol LIMIT 60`,
    db.closedPnl.findMany({
      where: { environment, accountId },
      select: { symbol: true, orderId: true, closedAt: true, quantity: true, pnl: true },
      orderBy: [{ closedAt: "desc" }, { orderId: "asc" }],
      take: 30,
    }),
  ]);
  return {
    snapshot: (snapshot?.data as DashboardSnapshot | undefined) ?? null,
    currentSignals: currentSignals.map((row): Signal => ({
      ...row, symbol: row.symbol as Symbol, decision: row.decision as Decision | null,
      candleClose: row.candleClose.toISOString(),
    })),
    decisions: decisions.map((row): Evaluation => ({ ...row, candleClose: row.candleClose.toISOString() })),
    pnl: pnl.map((row): ClosedPnl => ({ ...row, symbol: row.symbol as Symbol, closedAt: row.closedAt.toISOString() })),
  };
}

export type Cycle = { environment: Environment; accountId: string; closeAt: number };

function orderKey({ environment, accountId, closeAt }: Cycle, symbol: Symbol) {
  return { environment, accountId, candleClose: new Date(closeAt), symbol };
}

export async function claimCycle(db: Database, cycle: Cycle, generation: number, symbols: readonly Symbol[]) {
  if (!symbols.length) return [];
  const claimed = await db.$queryRaw<{ symbol: Symbol }[]>`INSERT INTO tradepilot.current_signals
    (environment, account_id, candle_close, generation, symbol, status)
    SELECT ${cycle.environment}, ${cycle.accountId}, ${new Date(cycle.closeAt)}, ${generation},
      unnest(ARRAY[${Prisma.join(symbols)}]::text[]), 'Processing'
    ON CONFLICT (environment,account_id,symbol) DO UPDATE SET candle_close=excluded.candle_close,
      generation=excluded.generation, status=excluded.status, decision=NULL, detail=NULL
    WHERE tradepilot.current_signals.candle_close < excluded.candle_close RETURNING symbol`;
  return claimed.map(({ symbol }) => symbol);
}

export async function recordSignal(db: Database, cycle: Cycle, symbol: Symbol, status: string, detail: string | null,
  decision?: Decision) {
  await db.currentSignal.updateMany({ where: orderKey(cycle, symbol), data: { status, detail, decision } });
}

export async function stageOrder(cycle: Cycle, symbol: Symbol, linkId: string, plan: OrderPlan,
  evaluation: { generation: number; decision: Decision; snapshot: Prisma.InputJsonObject }) {
  await transaction(async (db) => {
    await db.order.create({ data: { ...orderKey(cycle, symbol), linkId, plan, evaluation }, select: { linkId: true } });
    await recordSignal(db, cycle, symbol, "Staged", "Preparing order submission.");
  });
}

export async function saveFilledEvaluation(db: Database, linkId: string, detail: string) {
  await db.$executeRaw`INSERT INTO tradepilot.evaluations (environment,account_id,candle_close,symbol,generation,snapshot,decision,status,detail)
    SELECT o.environment, o.account_id, o.candle_close, o.symbol,
      COALESCE(e.generation, (o.evaluation->>'generation')::integer),
      COALESCE(e.snapshot, o.evaluation->'snapshot'), COALESCE(e.decision, o.evaluation->'decision'), 'Executed', ${detail}
    FROM tradepilot.orders o LEFT JOIN tradepilot.evaluations e USING (environment,account_id,candle_close,symbol)
    WHERE o.link_id=${linkId} AND (o.evaluation IS NOT NULL OR e.symbol IS NOT NULL)
    ON CONFLICT (environment,account_id,candle_close,symbol) DO UPDATE SET status=excluded.status, detail=excluded.detail`;
}

export async function updateOrder(db: Database, linkId: string, status: string, settled: boolean,
  orderId: string | null = null, filledQuantity: string | null = null, avgPrice: string | null = null) {
  await db.$executeRaw`UPDATE tradepilot.orders SET status=${status}, settled=${settled}, order_id=COALESCE(${orderId},order_id),
    filled_quantity=COALESCE(${filledQuantity},filled_quantity), avg_price=COALESCE(${avgPrice},avg_price),
    evaluation=CASE WHEN ${settled} THEN NULL ELSE evaluation END, updated_at=now() WHERE link_id=${linkId}`;
}

export async function pendingOrders(db: Database, environment: Environment, accountId: string) {
  return db.order.findMany({
    where: { environment, accountId, settled: false },
    select: { symbol: true, linkId: true, candleClose: true, status: true },
    orderBy: { candleClose: "asc" },
  }) as Promise<{ symbol: Symbol; linkId: string; candleClose: Date; status: string }[]>;
}

export async function hasPendingOrders(db: Database, environment: Environment, accountId: string) {
  return Boolean(await db.order.findFirst({
    where: { environment, accountId, settled: false }, select: { linkId: true },
  }));
}

export async function savePnl(db: Database, environment: Environment, accountId: string, row: ClosedPnl) {
  await db.$executeRaw`INSERT INTO tradepilot.closed_pnl (environment,account_id,symbol,order_id,closed_at,quantity,pnl)
    VALUES (${environment}, ${accountId}, ${row.symbol}, ${row.orderId}, ${new Date(row.closedAt)}, ${row.quantity}, ${row.pnl})
    ON CONFLICT (environment,account_id,symbol,order_id) DO UPDATE
    SET closed_at=excluded.closed_at, quantity=excluded.quantity, pnl=excluded.pnl
    WHERE tradepilot.closed_pnl.closed_at <= excluded.closed_at`;
  if (row.details) {
    // Legacy databases still retain the original closed P&L record before migration.
    await db.closedPnl.updateMany({ where: { environment, accountId, symbol: row.symbol, orderId: row.orderId,
      closedAt: new Date(row.closedAt) }, data: { details: row.details } }).catch(() => {});
  }
}

export async function pnlCursor(db: Database, environment: Environment, accountId: string, symbol: Symbol) {
  const row = await db.pnlSync.findUnique({
    where: { environment_accountId_symbol: { environment, accountId, symbol } }, select: { through: true },
  });
  return row?.through.getTime();
}

export async function savePnlCursor(db: Database, environment: Environment, accountId: string, symbol: Symbol, through: number) {
  await db.$executeRaw`INSERT INTO tradepilot.pnl_sync (environment,account_id,symbol,through)
    VALUES (${environment}, ${accountId}, ${symbol}, ${new Date(through)})
    ON CONFLICT (environment,account_id,symbol) DO UPDATE SET through=GREATEST(tradepilot.pnl_sync.through,excluded.through)`;
}

export async function sampleBalance(db: Database, environment: Environment, accountId: string, snapshot: DashboardSnapshot) {
  const balance = snapshot.balance;
  if (!accountId || !balance || !balance.capturedAt) return;
  const { wallet, equity, realized, unrealized, capturedAt } = balance;
  const bucket = new Date(Math.floor(capturedAt / 60_000) * 60_000);
  await db.equitySample.createMany({ skipDuplicates: true, data: [{
    environment, accountId, bucket, capturedAt: new Date(capturedAt), wallet, equity, realized, unrealized,
  }] });
}
