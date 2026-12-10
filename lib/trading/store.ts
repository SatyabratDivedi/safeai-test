import pg from "pg";
import type { PoolClient } from "pg";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { ClosedPnl, Credentials, DashboardSnapshot, Decision, Environment, Evaluation, Settings, Signal, Symbol } from "./types.ts";
import type { OrderPlan } from "./risk.ts";

let database: pg.Pool | undefined;
export function pool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is missing.");
  database ??= new pg.Pool({ connectionString, max: 8, connectionTimeoutMillis: 4_000, statement_timeout: 10_000 });
  return database;
}

export async function transaction<T>(work: (db: PoolClient) => Promise<T>, db?: PoolClient): Promise<T> {
  const connection = db ?? await pool().connect();
  try {
    await connection.query("BEGIN");
    const result = await work(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    if (!db) connection.release();
  }
}

export type Bot = Settings & { running: boolean; generation: number; startedAt: Date | null; workerAt: Date | null };
type Account = { environment: Environment; accountId: string; sealed: string; canTrade: boolean };

export async function bot(db: Pick<PoolClient, "query"> = pool(), lock = false) {
  const result = await db.query<Bot>(`SELECT environment, leverage, risk_percent AS "riskPercent",
    min_confidence AS "minConfidence", order_type AS "orderType", running, generation,
    started_at AS "startedAt", worker_at AS "workerAt" FROM tradepilot.bot WHERE singleton${lock ? " FOR UPDATE" : ""}`);
  if (!result.rows[0]) throw new Error("Trading database migration is required.");
  return result.rows[0];
}

export async function accounts(db: Pick<PoolClient, "query"> = pool()) {
  const result = await db.query<Account>(`SELECT environment, account_id AS "accountId", sealed, can_trade AS "canTrade"
    FROM tradepilot.credentials`);
  return result.rows;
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

export async function saveAccount(db: PoolClient, account: Account) {
  await db.query(`INSERT INTO tradepilot.credentials (environment, account_id, sealed, can_trade) VALUES ($1,$2,$3,$4)
    ON CONFLICT (environment) DO UPDATE SET account_id=excluded.account_id, sealed=excluded.sealed,
      can_trade=excluded.can_trade`, [account.environment, account.accountId, account.sealed, account.canTrade]);
}

export async function saveSettings(db: PoolClient, settings: Settings) {
  await db.query(`UPDATE tradepilot.bot SET environment=$1, leverage=$2, risk_percent=$3, min_confidence=$4,
    order_type=$5, generation=generation+1, running=false, started_at=NULL WHERE singleton`,
  [settings.environment, settings.leverage, settings.riskPercent, settings.minConfidence, settings.orderType]);
}

export async function setRunning(db: PoolClient, running: boolean) {
  await db.query(`UPDATE tradepilot.bot SET running=$1, generation=generation+1,
    started_at=CASE WHEN $1 THEN clock_timestamp() ELSE NULL END WHERE singleton AND (NOT $1 OR running IS DISTINCT FROM $1)`, [running]);
}

export async function heartbeat(db: PoolClient) {
  await db.query("UPDATE tradepilot.bot SET worker_at=clock_timestamp() WHERE singleton");
}

export async function saveSnapshot(db: PoolClient, environment: Environment, accountId: string, snapshot: DashboardSnapshot) {
  await db.query(`INSERT INTO tradepilot.snapshots (environment, account_id, captured_at, data) VALUES ($1,$2,$3,$4)
    ON CONFLICT (environment,account_id) DO UPDATE SET captured_at=excluded.captured_at, data=excluded.data
    WHERE tradepilot.snapshots.captured_at <= excluded.captured_at`,
  [environment, accountId, new Date(snapshot.updatedAt), snapshot]);
}

export async function dashboardHistory(environment: Environment, accountId: string, generation: number) {
  const [snapshot, currentSignals, decisions, pnl] = await Promise.all([
    pool().query<{ data: DashboardSnapshot }>("SELECT data FROM tradepilot.snapshots WHERE environment=$1 AND account_id=$2",
      [environment, accountId]),
    pool().query<Signal>(`SELECT symbol, candle_close AS "candleClose", decision, status, detail
      FROM tradepilot.current_signals WHERE environment=$1 AND account_id=$2 AND generation=$3 ORDER BY symbol`,
    [environment, accountId, generation]),
    pool().query<Evaluation>(`SELECT e.symbol, e.candle_close AS "candleClose", e.decision, e.status, e.detail,
      o.status AS "orderStatus", o.filled_quantity AS "filledQuantity"
      FROM tradepilot.evaluations e JOIN tradepilot.orders o USING (environment, account_id, candle_close, symbol)
      WHERE o.environment=$1 AND o.account_id=$2 AND (e.status='Executed' OR NULLIF(o.filled_quantity, '')::numeric > 0)
      ORDER BY e.candle_close DESC, e.symbol LIMIT 60`, [environment, accountId]),
    pool().query<ClosedPnl>(`SELECT symbol, order_id AS "orderId", closed_at AS "closedAt", quantity, pnl
      FROM tradepilot.closed_pnl WHERE environment=$1 AND account_id=$2 ORDER BY closed_at DESC, order_id LIMIT 30`,
    [environment, accountId]),
  ]);
  return { snapshot: snapshot.rows[0]?.data ?? null, currentSignals: currentSignals.rows, decisions: decisions.rows, pnl: pnl.rows };
}

export type Cycle = { environment: Environment; accountId: string; closeAt: number };
const cycleKey = (cycle: Cycle) => [cycle.environment, cycle.accountId, new Date(cycle.closeAt)];

export async function claimCycle(db: PoolClient, cycle: Cycle, generation: number, symbols: readonly Symbol[]) {
  const result = await db.query<{ symbol: Symbol }>(`INSERT INTO tradepilot.current_signals
    (environment, account_id, candle_close, generation, symbol, status)
    SELECT $1,$2,$3,$4,unnest($5::text[]),'Processing'
    ON CONFLICT (environment,account_id,symbol) DO UPDATE SET candle_close=excluded.candle_close,
      generation=excluded.generation, status=excluded.status, decision=NULL, detail=NULL
    WHERE tradepilot.current_signals.candle_close < excluded.candle_close RETURNING symbol`,
  [...cycleKey(cycle), generation, symbols]);
  return result.rows.map(({ symbol }) => symbol);
}

export async function recordSignal(db: PoolClient, cycle: Cycle, symbol: Symbol, status: string, detail: string | null,
  decision?: Decision) {
  await db.query(`UPDATE tradepilot.current_signals SET status=$5, detail=$6, decision=COALESCE($7,decision)
    WHERE environment=$1 AND account_id=$2 AND candle_close=$3 AND symbol=$4`,
  [...cycleKey(cycle), symbol, status, detail, decision ?? null]);
}

export async function stageOrder(db: PoolClient, cycle: Cycle, symbol: Symbol, linkId: string, plan: OrderPlan,
  evaluation: { generation: number; decision: Decision; snapshot: object }) {
  await transaction(async () => {
    await db.query(`INSERT INTO tradepilot.orders (environment,account_id,candle_close,symbol,link_id,plan,evaluation)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [...cycleKey(cycle), symbol, linkId, plan, evaluation]);
    await recordSignal(db, cycle, symbol, "Staged", "Preparing order submission.");
  }, db);
}

export async function saveFilledEvaluation(db: PoolClient, linkId: string, detail: string) {
  await db.query(`INSERT INTO tradepilot.evaluations (environment,account_id,candle_close,symbol,generation,snapshot,decision,status,detail)
    SELECT o.environment, o.account_id, o.candle_close, o.symbol,
      COALESCE(e.generation, (o.evaluation->>'generation')::integer),
      COALESCE(e.snapshot, o.evaluation->'snapshot'), COALESCE(e.decision, o.evaluation->'decision'), 'Executed', $2
    FROM tradepilot.orders o LEFT JOIN tradepilot.evaluations e USING (environment,account_id,candle_close,symbol)
    WHERE o.link_id=$1 AND (o.evaluation IS NOT NULL OR e.symbol IS NOT NULL)
    ON CONFLICT (environment,account_id,candle_close,symbol) DO UPDATE SET status=excluded.status, detail=excluded.detail`,
  [linkId, detail]);
}

export async function updateOrder(db: PoolClient, linkId: string, status: string, settled: boolean,
  orderId: string | null = null, filledQuantity: string | null = null, avgPrice: string | null = null) {
  await db.query(`UPDATE tradepilot.orders SET status=$2, settled=$3, order_id=COALESCE($4,order_id),
    filled_quantity=COALESCE($5,filled_quantity), avg_price=COALESCE($6,avg_price),
    evaluation=CASE WHEN $3 THEN NULL ELSE evaluation END, updated_at=now() WHERE link_id=$1`,
  [linkId, status, settled, orderId, filledQuantity, avgPrice]);
}

export async function pendingOrders(db: PoolClient, environment: Environment, accountId: string) {
  const result = await db.query<{ symbol: Symbol; linkId: string; candleClose: Date; status: string }>(`
    SELECT symbol, link_id AS "linkId", candle_close AS "candleClose", status FROM tradepilot.orders
    WHERE environment=$1 AND account_id=$2 AND NOT settled ORDER BY candle_close`, [environment, accountId]);
  return result.rows;
}

export async function savePnl(db: PoolClient, environment: Environment, accountId: string, row: ClosedPnl) {
  await db.query(`INSERT INTO tradepilot.closed_pnl (environment,account_id,symbol,order_id,closed_at,quantity,pnl)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (environment,account_id,symbol,order_id) DO UPDATE
    SET closed_at=excluded.closed_at, quantity=excluded.quantity, pnl=excluded.pnl
    WHERE tradepilot.closed_pnl.closed_at <= excluded.closed_at`,
  [environment, accountId, row.symbol, row.orderId, row.closedAt, row.quantity, row.pnl]);
}

export async function pnlCursor(db: PoolClient, environment: Environment, accountId: string, symbol: Symbol) {
  const { rows } = await db.query<{ through: Date }>(`
    SELECT through FROM tradepilot.pnl_sync WHERE environment=$1 AND account_id=$2 AND symbol=$3`,
  [environment, accountId, symbol]);
  return rows[0]?.through.getTime();
}

export async function savePnlCursor(db: PoolClient, environment: Environment, accountId: string, symbol: Symbol, through: number) {
  await db.query(`INSERT INTO tradepilot.pnl_sync (environment,account_id,symbol,through) VALUES ($1,$2,$3,$4)
    ON CONFLICT (environment,account_id,symbol) DO UPDATE SET through=GREATEST(tradepilot.pnl_sync.through,excluded.through)`,
  [environment, accountId, symbol, new Date(through)]);
}
