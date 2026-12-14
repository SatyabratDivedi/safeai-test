import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Prisma } from "../generated/prisma/client.ts";
import { analyze, GeminiConfigError, indicators } from "./analysis.ts";
import { Bybit, BybitError, terminalOrders } from "./bybit.ts";
import { tradingDatabase } from "./database.ts";
import { applyLiquidationSetup, belowLiquidationLevel, findLiquidationSetup, liquidationProfile } from "./liquidation.ts";
import type { LiquidationProfile, LiquidationSetup } from "./liquidation.ts";
import { orderPlan } from "./risk.ts";
import {
  accounts, bot, claimCycle, heartbeat, pendingOrders, pnlCursor, recordSignal, saveFilledEvaluation,
  savePnl, savePnlCursor, saveSnapshot, stageOrder, transaction, unseal, updateOrder,
} from "./store.ts";
import type { Bot, Cycle, Database } from "./store.ts";
import { intervalMs, nextCandleClose, settlementMs, symbols } from "./types.ts";
import type { Candle, Decision, Environment, Symbol } from "./types.ts";

const dispatchDeadlineMs = 120_000;
const startWindowMs = 25_000;
const heatmapLeadMs = 15_000;
const dayMs = 86_400_000;
const rejectedCodes = new Set([10001, 10003, 10004, 10005, 110001, 110003, 110004, 110007, 110012, 110017, 110094]);
type Analysis = {
  decision: Decision; atr: number; hadPosition: boolean; snapshot: Prisma.InputJsonObject; liquidation: LiquidationSetup | null;
};
type HeatmapCapture = { profile: LiquidationProfile } | { error: string };

function detail(error: unknown) {
  if (!(error instanceof Error)) return "Unexpected server error.";
  if (error.name === "TimeoutError") return "An upstream request timed out.";
  if (error instanceof GeminiConfigError) return error.message;
  // These errors contain endpoint names and codes only. Avoid dumping upstream bodies, SQL, or configuration.
  return /^(Bybit |MarginPad |Gemini |The analysis |Invalid analysis |Waiting for |Use a Unified |fetch failed)/.test(error.message)
    ? error.message : "Upstream data or trading storage is unavailable.";
}

async function withLock(name: string, work: (db: Database, signal: AbortSignal) => Promise<void>) {
  const { client, pool } = tradingDatabase();
  // The lock stays on this session while Prisma commits each database operation independently.
  const connection = await pool.connect();
  const stop = new AbortController();
  const onError = (error: Error) => stop.abort(error);
  connection.on("error", onError);
  let discard = true;
  try {
    const { rows } = await connection.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS acquired", [`tradepilot:${name}`]);
    if (rows[0].acquired) {
      try {
        await work(client, stop.signal);
      } finally {
        await connection.query("SELECT pg_advisory_unlock(hashtext($1))", [`tradepilot:${name}`]);
      }
    }
    discard = false;
  } finally {
    connection.off("error", onError);
    connection.release(discard);
  }
}

export function eligibleClose(now: number) {
  const close = Math.floor((now - settlementMs) / intervalMs) * intervalMs;
  return now - close <= startWindowMs ? close : null;
}

export function eligibleHeatmapStart(now: number) {
  const start = nextCandleClose(now);
  return start - now <= heatmapLeadMs ? start : null;
}

export class HeatmapCaptures {
  private readonly byStart = new Map<number, Map<Symbol, HeatmapCapture>>();

  async capture(sweepStart: number) {
    // The next candle's capture runs before the current candle is evaluated.
    for (const start of this.byStart.keys()) {
      if (start < sweepStart - intervalMs) this.byStart.delete(start);
    }
    const captures = new Map<Symbol, HeatmapCapture>();
    await Promise.all(symbols.map(async (symbol) => {
      try {
        captures.set(symbol, { profile: await liquidationProfile(symbol, sweepStart) });
      } catch (error) {
        captures.set(symbol, { error: detail(error) });
      }
    }));
    this.byStart.set(sweepStart, captures);
  }

  forClose(closeAt: number, symbol: Symbol) {
    return this.byStart.get(closeAt - intervalMs)?.get(symbol);
  }

  missingSnapshotStatus(closeAt: number, symbol: Symbol) {
    const next = this.byStart.get(closeAt)?.get(symbol);
    if (next && "profile" in next) {
      return { status: "Warming up", detail: "MarginPad snapshot ready for the next five-minute close. Keep the worker running." };
    }
    if (next) {
      return { status: "Skipped", detail: `No pre-open snapshot for this candle. The next capture also failed. ${next.error}` };
    }
    return { status: "Skipped", detail: "No pre-open MarginPad snapshot. Keep the worker running through a full five-minute candle." };
  }
}

async function settledCandles(exchange: Bybit, symbol: Symbol, closeAt: number) {
  for (let retry = 0; retry < 3; retry++) {
    try {
      return await exchange.candles(symbol, closeAt);
    } catch (error) {
      if (retry === 2) throw error;
      await sleep(1_500 * (retry + 1));
    }
  }
  throw new Error("Bybit closed candle retry limit reached.");
}

async function evaluate(db: Database, exchange: Bybit, cycle: Cycle, symbol: Symbol, heatmaps?: HeatmapCaptures): Promise<Analysis | null> {
  try {
    let heatmap: LiquidationProfile | undefined;
    if (heatmaps) {
      const captured = heatmaps.forClose(cycle.closeAt, symbol);
      if (!captured) {
        const { status, detail: reason } = heatmaps.missingSnapshotStatus(cycle.closeAt, symbol);
        await recordSignal(db, cycle, symbol, status, reason);
        return null;
      }
      if ("error" in captured) throw new Error(captured.error);
      heatmap = captured.profile;
    }
    const [candles, allTickers, interest, funding, account] = await Promise.all([
      settledCandles(exchange, symbol, cycle.closeAt), exchange.tickers(symbol),
      exchange.openInterest(symbol, Date.now()), exchange.funding24h(symbol, cycle.closeAt), exchange.positions(symbol),
    ]);
    const quotes = allTickers.get(symbol);
    if (!quotes) throw new Error("Bybit ticker is missing.");
    const computed = indicators(candles);
    const liquidation = heatmap ? findLiquidationSetup(heatmap, candles.at(-2)!.close, candles.at(-1)!) : null;
    const snapshot = { candles: candles.slice(-100), indicators: computed, ...quotes,
      open_interest_sample: interest, funding_24h: funding, positions: account.positions,
      has_open_position: account.positions.length > 0, ...(heatmap ? { liquidation_heatmap: liquidation } : {}) };
    const proposed = await analyze(symbol, { ...snapshot, candles: snapshot.candles.slice(-50) });
    const decision = applyLiquidationSetup(proposed, liquidation, quotes, computed.atr14);
    await recordSignal(db, cycle, symbol, "Decided", null, decision);
    return { decision, atr: computed.atr14, hadPosition: account.positions.length > 0, snapshot, liquidation };
  } catch (error) {
    await recordSignal(db, cycle, symbol, "Error", detail(error));
    return null;
  }
}

async function execute(db: Database, exchange: Bybit, cycle: Cycle, config: Bot, analysis: Analysis,
  reserved: number, signal: AbortSignal) {
  const { decision, atr, hadPosition, snapshot, liquidation } = analysis;
  const { symbol } = decision;
  const log = (status: string, reason: string) => recordSignal(db, cycle, symbol, status, reason);
  const skip = async (reason: string) => { await log("Skipped", reason); return 0; };
  const expired = () => Date.now() >= cycle.closeAt + dispatchDeadlineMs;
  if (decision.action === "HOLD") {
    await log("Hold", decision.reasoning);
    return 0;
  }
  if (signal.aborted) return skip("The worker can no longer submit orders.");
  if (hadPosition) return skip("The pair already had an open position.");
  if (decision.confidence < config.minConfidence) return skip("Confidence is below the configured threshold.");
  if (expired()) return skip("The candle execution window has closed.");
  const pending = await pendingOrders(db, cycle.environment, cycle.accountId);
  if (pending.some((row) => row.symbol === symbol || row.status === "Unconfirmed" || row.status === "Staged" ||
    row.candleClose.getTime() !== cycle.closeAt)) {
    return skip("An earlier order still needs exchange confirmation.");
  }

  const [margin, permission, instrument, initialPosition, workingEntry] = await Promise.all([
    exchange.marginMode(), exchange.validateKey(), exchange.instrument(symbol), exchange.positions(symbol),
    exchange.hasWorkingEntry(symbol),
  ]);
  if (!permission.canTrade || permission.accountId !== cycle.accountId || margin !== "ISOLATED_MARGIN") {
    return skip("A derivatives trade key and isolated UTA margin are required.");
  }
  if (initialPosition.positions.length || workingEntry) return skip("An open position or working entry already exists.");
  if (!initialPosition.oneWay || initialPosition.autoAddMargin) return skip("One-way positions with auto-add margin off are required.");
  if (expired()) return skip("The candle execution window has closed.");

  const quoteStartedAt = Date.now();
  const [positions, entryOrder, balance, allTickers] = await Promise.all([
    exchange.positions(symbol), exchange.hasWorkingEntry(symbol), exchange.balance(true), exchange.tickers(symbol),
  ]);
  if (positions.positions.length || entryOrder || !positions.oneWay || positions.autoAddMargin) {
    return skip("The position or working-order state changed during validation.");
  }
  const quote = allTickers.get(symbol);
  if (!quote) return skip("Bybit ticker is missing.");
  if (liquidation?.state === "rejected" && !belowLiquidationLevel(quote, liquidation.level)) {
    return skip("Price reclaimed the estimated short-liquidation level before submission.");
  }
  const plan = orderPlan(decision, config, quote, atr, balance, instrument, reserved);
  if (typeof plan === "string") return skip(plan);

  const active = await bot(db);
  if (!active.running || active.generation !== config.generation || expired() || signal.aborted) {
    return skip("The bot was paused, settings changed, or the worker stopped.");
  }
  try {
    await exchange.setLeverage(symbol, config.leverage);
  } catch (error) {
    await log("Error", detail(error));
    return 0;
  }
  const [latestPosition, latestEntry] = await Promise.all([exchange.positions(symbol), exchange.hasWorkingEntry(symbol)]);
  if (latestPosition.positions.length || latestEntry || !latestPosition.oneWay || latestPosition.autoAddMargin) {
    return skip("The position or working-order state changed while applying leverage.");
  }

  const linkId = "tp-" + createHash("sha256")
    .update(`${cycle.environment}:${cycle.accountId}:${symbol}:${cycle.closeAt}`).digest("hex").slice(0, 30);
  await stageOrder(cycle, symbol, linkId, plan, { generation: config.generation, decision, snapshot });
  return transaction(async (tx) => {
    const latest = await bot(tx, true);
    const record = async (status: string, orderStatus: string, reason: string, settled: boolean, orderId?: string) => {
      await updateOrder(tx, linkId, orderStatus, settled, orderId);
      await recordSignal(tx, cycle, symbol, status, reason);
    };
    if (!latest.running || latest.generation !== config.generation || expired() || signal.aborted ||
      Date.now() - quoteStartedAt > 12_000) {
      await record("Skipped", "Skipped", "The bot was paused, settings changed, or the quote expired.", true);
      return 0;
    }
    let orderId: string;
    try {
      orderId = await exchange.createOrder(symbol, linkId, plan.params);
    } catch (error) {
      const rejected = error instanceof BybitError && rejectedCodes.has(error.code);
      await record(rejected ? "Rejected" : "Unconfirmed", rejected ? "Rejected" : "Unconfirmed",
        rejected ? detail(error) : "Submission outcome is unknown. The worker will check the exchange.", rejected);
      return rejected ? 0 : plan.reservedMargin;
    }
    await record("Submitted", "Acknowledged", "Bybit accepted the request. Waiting for fill confirmation.", false, orderId);
    return plan.reservedMargin;
  });
}

export async function runCycle(closeAt: number, signal?: AbortSignal, heatmaps?: HeatmapCaptures) {
  await withLock("cycle", async (db, lockSignal) => {
    const cycleSignal = signal ? AbortSignal.any([signal, lockSignal]) : lockSignal;
    const config = await bot(db);
    if (Date.now() - closeAt > startWindowMs || !config.running || !config.startedAt || config.startedAt.getTime() > closeAt) return;
    const account = (await accounts(db)).find((item) => item.environment === config.environment);
    if (!account) return;
    const cycle = { environment: config.environment, accountId: account.accountId, closeAt };
    const claimed = await claimCycle(db, cycle, config.generation, symbols);
    if (!claimed.length) return;
    let exchange: Bybit;
    try {
      exchange = new Bybit(config.environment, unseal(account));
    } catch {
      await Promise.all(claimed.map((symbol) =>
        recordSignal(db, cycle, symbol, "Error", "Stored Bybit credentials could not be decrypted.")));
      return;
    }
    const decisions = await Promise.all(claimed.map((symbol) => evaluate(db, exchange, cycle, symbol, heatmaps)));
    let reserved = 0;
    for (const result of decisions) {
      if (!result) continue;
      try {
        reserved += await execute(db, exchange, cycle, config, result, reserved, cycleSignal);
      } catch (error) {
        await recordSignal(db, cycle, result.decision.symbol, "Error", detail(error));
      }
    }
  });
}

const chartCache = new Map<string, { closeAt: number; candles: Candle[] }>();

async function chart(exchange: Bybit, symbol: Symbol, now: number) {
  const closeAt = Math.floor((now - settlementMs) / intervalMs) * intervalMs;
  const key = `${exchange.environment}:${symbol}`;
  const cached = chartCache.get(key);
  if (cached?.closeAt === closeAt) return cached.candles;
  const candles = await exchange.candles(symbol, closeAt, 48);
  chartCache.set(key, { closeAt, candles });
  return candles;
}

async function refreshDashboard() {
  await withLock("dashboard", async (db) => {
    await heartbeat(db);
    const config = await bot(db);
    const account = (await accounts(db)).find((item) => item.environment === config.environment);
    const exchange = new Bybit(config.environment);
    const issues: string[] = [];
    const accountId = account?.accountId ?? "";
    const capture = async <T>(label: string, promise: Promise<T>) => {
      try {
        return await promise;
      } catch (error) {
        issues.push(`${label} · ${detail(error)}`);
        return null;
      }
    };
    const quotes = capture("Market data", exchange.tickers());
    let signed: Bybit | undefined;
    if (account) {
      try {
        signed = new Bybit(config.environment, unseal(account));
      } catch {
        issues.push("Bybit credentials could not be decrypted.");
      }
    }
    const positionData = signed
      ? Promise.all(symbols.map((symbol) => capture(symbol, signed.positions(symbol)))) : null;
    const balance = signed ? capture("USDT wallet", signed.marginMode().then((mode) => signed.balance(mode === "ISOLATED_MARGIN"))) : null;
    const charts = Promise.all(symbols.map((symbol) => capture(`${symbol} chart`, chart(exchange, symbol, Date.now()))));
    const [allQuotes, allPositions, wallet, history] = await Promise.all([quotes, positionData, balance, charts]);
    await saveSnapshot(db, config.environment, accountId, {
      updatedAt: Date.now(), balance: wallet, issues,
      assets: symbols.map((symbol, i) => ({ symbol, ticker: allQuotes?.get(symbol) ?? null,
        positions: allPositions?.[i]?.positions ?? null, candles: history[i] ?? [] })),
    });
  });
}

async function reconcile(db: Database, exchange: Bybit, accountId: string) {
  const { environment } = exchange;
  for (const pending of await pendingOrders(db, environment, accountId)) {
    const cycle = { environment, accountId, closeAt: pending.candleClose.getTime() };
    // Wait out the dispatch window before reconciling an intent whose submission has not been recorded.
    const dispatchElapsed = Date.now() - cycle.closeAt > dispatchDeadlineMs + 20_000;
    if (pending.status === "Staged" && !dispatchElapsed) continue;
    const order = await exchange.findOrder(pending.symbol, pending.linkId);
    if (!order) {
      if (dispatchElapsed) {
        await updateOrder(db, pending.linkId, "Unconfirmed", false);
        await recordSignal(db, cycle, pending.symbol,
          "Unconfirmed", "Bybit has not reported the outcome. New entries are blocked for this account.");
      }
      continue;
    }
    const settled = terminalOrders.has(order.orderStatus);
    const filled = Number(order.cumExecQty) > 0;
    const reason = filled ? `Bybit filled ${order.cumExecQty} at ${order.avgPrice}.` : `Bybit order status: ${order.orderStatus}.`;
    await transaction(async (tx) => {
      if (filled) await saveFilledEvaluation(tx, pending.linkId, reason);
      await updateOrder(tx, pending.linkId, order.orderStatus, settled, order.orderId, order.cumExecQty, order.avgPrice);
      const status = filled ? (settled ? "Executed" : "Partially filled") : (settled ? "Unfilled" : "Working");
      await recordSignal(tx, cycle, pending.symbol, status, reason);
    });
  }
}

async function reconcileAccounts() {
  await withLock("reconcile", async (db) => {
    for (const account of await accounts(db)) {
      try {
        await reconcile(db, new Bybit(account.environment, unseal(account)), account.accountId);
      } catch (error) {
        console.warn(`Order reconciliation (${account.environment}): ${detail(error)}`);
      }
    }
  });
}

async function syncPnl() {
  await withLock("pnl", async (db) => {
    for (const account of await accounts(db)) {
      const { environment, accountId } = account;
      try {
        const exchange = new Bybit(environment, unseal(account));
        for (const symbol of symbols) {
          const now = Date.now();
          const previous = await pnlCursor(db, environment, accountId, symbol);
          const start = Math.max(now - 730 * dayMs, previous ? previous - 900_000 : now - 7 * dayMs);
          const end = Math.min(now, start + 7 * dayMs);
          for await (const item of exchange.closedPnl(symbol, start, end)) await savePnl(db, environment, accountId, item);
          await savePnlCursor(db, environment, accountId, symbol, end);
        }
      } catch (error) {
        console.warn(`Closed PnL sync (${environment}): ${detail(error)}`);
      }
    }
  });
}

export async function runWorker(signal: AbortSignal) {
  const heatmaps = process.env.TRADING_LIQUIDATION_HEATMAP === "false" ? undefined : new HeatmapCaptures();
  async function repeat(task: () => Promise<void>, delay: () => number) {
    while (!signal.aborted) {
      try {
        await task();
      } catch (error) {
        console.warn(`TradePilot worker: ${detail(error)}`);
      }
      await sleep(Math.max(1, delay()), undefined, { signal }).catch(() => {});
    }
  }
  await Promise.all([
    repeat(refreshDashboard, () => 8_000),
    repeat(reconcileAccounts, () => 6_000),
    repeat(syncPnl, () => 60_000),
    repeat(async () => {
      const now = Date.now();
      const close = eligibleClose(now);
      if (close !== null) await runCycle(close, signal, heatmaps);
      const sweepStart = eligibleHeatmapStart(now);
      if (heatmaps && sweepStart !== null && !signal.aborted && (await bot()).running) await heatmaps.capture(sweepStart);
    }, () => {
      const now = Date.now();
      const nextEvaluation = nextCandleClose(now - settlementMs) + settlementMs;
      if (!heatmaps) return nextEvaluation - now;
      const nextCapture = nextCandleClose(now + heatmapLeadMs) - heatmapLeadMs;
      return Math.min(nextEvaluation, nextCapture) - now;
    }),
  ]);
}
