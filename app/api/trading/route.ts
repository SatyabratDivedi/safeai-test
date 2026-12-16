import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isIPv4 } from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { geminiConfig, GeminiConfigError, indicators } from "../../../lib/trading/analysis.ts";
import { Bybit, BybitError } from "../../../lib/trading/bybit.ts";
import { chartIntervals } from "../../../lib/trading/chart-intervals.ts";
import { tradingDatabase } from "../../../lib/trading/database.ts";
import { accountRecords, accountScope, performanceHistory, workerEvents } from "../../../lib/trading/terminal-history.ts";
import { dashboardSnapshot } from "../../../lib/trading/dashboard.ts";
import { orderPlan, validSettings } from "../../../lib/trading/risk.ts";
import {
  accounts, bot, dashboardHistory, encryptionConfigured, hasPendingOrders, recordSignal, saveAccount, saveSettings, seal, setRunning,
  stageOrder, transaction, unseal, updateOrder,
} from "../../../lib/trading/store.ts";
import { defaults, freshnessMs, symbols } from "../../../lib/trading/types.ts";
import type { Credentials, Dashboard, Decision, Environment, KeyIpPermissions, Settings, Symbol } from "../../../lib/trading/types.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cookieName = "tradepilot_session";
const maxAge = 8 * 60 * 60;
const privateHeaders = { "Cache-Control": "private, no-store" };

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: privateHeaders });
}

function password() {
  const configured = process.env.TRADING_ADMIN_PASSWORD ?? "";
  return configured.length >= 24 ? configured : "";
}

function equal(a: string, b: string) {
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}

function signature(expiry: string, secret: string) {
  return createHmac("sha256", secret).update(`tradepilot-session:${expiry}`).digest("base64url");
}

function authorized(request: NextRequest) {
  const secret = password();
  const [expiry, mac] = request.cookies.get(cookieName)?.value.split(".") ?? [];
  return Boolean(secret && expiry && mac && /^\d+$/.test(expiry) && Number(expiry) > Date.now() &&
    equal(mac, signature(expiry, secret)));
}

function currentOrigin(request: NextRequest) {
  return new URL(process.env.TRADING_APP_ORIGIN || request.url);
}

function emptyDashboard(authenticated: boolean, error?: string): Dashboard {
  return {
    authenticated, configured: Boolean(password() && process.env.DATABASE_URL && encryptionConfigured()),
    settings: defaults, connected: { testnet: false, mainnet: false }, running: false,
    workerAt: null, snapshot: null, currentSignals: [], decisions: [], pnl: [], error,
  };
}

export async function GET(request: NextRequest) {
  const authenticated = authorized(request);
  const view = request.nextUrl.searchParams.get("view");
  const privateView = view === "performance" || view === "records" || view === "open" || view === "closes";
  if (!authenticated && privateView) return json({ error: "Sign in to view account history." }, 401);
  if (!authenticated) return json(emptyDashboard(false));
  try {
    const [config, credentials] = await Promise.all([bot(), accounts()]);
    const account = credentials.find(({ environment }) => environment === config.environment);
    const { environment } = config;
    const accountId = account?.accountId ?? "";
    const scope = accountScope(environment, accountId);
    if (privateView) {
      if (!account || request.nextUrl.searchParams.get("scope") !== scope) return json({ error: "Refresh account." }, 409);
      if (view === "closes") return json({ scope, closed: await tradingDatabase().client.closedPnl.findMany({
        where: { environment, accountId }, take: 5000, orderBy: { closedAt: "desc" },
        select: { orderId: true, symbol: true, quantity: true, pnl: true, closedAt: true, details: true },
      }) });
      if (view !== "performance") return json(await accountRecords(account, view === "open"));
      const hours = Number(request.nextUrl.searchParams.get("hours"));
      if (![0, 1, 6, 24, 168, 720].includes(hours)) return json({ error: "Unknown window." }, 400);
      return json(await performanceHistory(tradingDatabase().client, environment, accountId, hours ? Date.now() - hours * 3_600_000 : 0));
    }
    const [history, events] = await Promise.all([
      dashboardHistory(environment, accountId, config.generation),
      workerEvents(tradingDatabase().client, environment, accountId).catch(() => []),
    ]);
    let geminiConfigured = false;
    try { geminiConfigured = Boolean(geminiConfig()); } catch { /* Configuration only. */ }
    const settings: Settings = {
      environment: config.environment, orderType: config.orderType, leverage: config.leverage,
      riskPercent: config.riskPercent, minConfidence: config.minConfidence,
    };
    return json({
      authenticated: true, configured: encryptionConfigured(), settings,
      error: validSettings(config) ? undefined : "Run npm run trading:migrate to enable the new trade limits.",
      scope, events, geminiConfigured, startedAt: config.startedAt?.getTime() ?? null,
      running: config.running, workerAt: config.workerAt?.getTime() ?? null,
      connected: {
        testnet: credentials.some(({ environment }) => environment === "testnet"),
        mainnet: credentials.some(({ environment }) => environment === "mainnet"),
      }, ...history,
      snapshot: await dashboardSnapshot(history.snapshot, config.environment, account),
    } satisfies Dashboard);
  } catch {
    return json(emptyDashboard(true, "Trading database is unavailable. Check DATABASE_URL and run the migration."), 503);
  }
}

class RequestError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function readSettings(value: unknown) {
  if (!value || typeof value !== "object" || !validSettings(value as Partial<Settings>)) {
    throw new RequestError(`Use ${defaults.leverage}× leverage, ${defaults.riskPercent}% account risk and confidence from 75% to 100%.`);
  }
  return value as Settings;
}

function readCredentials(key: unknown, secret: unknown): Credentials | null {
  if (key === "" && secret === "") return null;
  if (typeof key !== "string" || typeof secret !== "string" ||
    !/^[\w-]{8,128}$/.test(key) || !/^[\w-]{16,256}$/.test(secret)) {
    throw new RequestError("Enter both the Bybit HMAC API key and its secret, or leave both fields blank.");
  }
  return { key, secret };
}

async function configure(body: Record<string, unknown>) {
  const settings = readSettings(body.settings);
  const credentials = readCredentials(body.key, body.secret);
  const before = await bot();
  if (before.running) throw new RequestError("Pause the bot before changing settings.", 409);
  const verified = credentials ? await new Bybit(settings.environment, credentials).validateKey() : null;
  await transaction(async (db) => {
    const current = await bot(db, true);
    if (current.running || current.generation !== before.generation) {
      throw new RequestError("Bot state changed. Refresh settings and try again.", 409);
    }
    if (credentials && verified) {
      const { accountId, canTrade } = verified;
      const account = (await accounts(db)).find(({ environment }) => environment === settings.environment);
      if (account && account.accountId !== accountId && await hasPendingOrders(db, account.environment, account.accountId)) {
        throw new RequestError("The previous account has an order awaiting confirmation.", 409);
      }
      await saveAccount(db, { accountId, canTrade, environment: settings.environment,
        sealed: seal(credentials, settings.environment, accountId) });
    }
    await saveSettings(db, settings);
  });
}

async function keyIpPermissions(environment: unknown): Promise<KeyIpPermissions> {
  if (environment !== "testnet" && environment !== "mainnet") {
    throw new RequestError("Choose Testnet or Mainnet.");
  }
  const account = (await accounts()).find((connection) => connection.environment === environment);
  if (!account) throw new RequestError("Save a Bybit key for this environment first.", 404);
  const { allowedIps } = await new Bybit(environment, unseal(account)).validateKey();
  return { allowedIps };
}

async function dashboardOutboundIp() {
  try {
    const response = await fetch("https://api.ipify.org", {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5_000),
    });
    if (response.ok) {
      const ip = (await response.text()).trim();
      if (isIPv4(ip)) return { ip };
    }
  } catch {
    // The lookup may be unavailable on hosts with restricted outbound networking.
  }
  throw new RequestError("Could not detect the dashboard’s public IPv4. Check from the host running TradePilot.", 502);
}

async function start(environmentConfirmation: unknown) {
  const config = await bot();
  if (!validSettings(config)) throw new RequestError("Run the trading migration to enable fixed risk settings.", 409);
  if (config.running) return;
  if (config.environment === "mainnet" && environmentConfirmation !== "mainnet") {
    throw new RequestError("Confirm that you want to start Mainnet trading.", 409);
  }
  if (!config.workerAt || Date.now() - config.workerAt.getTime() >= freshnessMs) {
    throw new RequestError("Start the trading worker and wait for it to connect.", 409);
  }
  geminiConfig();
  const account = (await accounts()).find(({ environment }) => environment === config.environment);
  if (!account) throw new RequestError("Save a Bybit API key for the selected environment in Trading settings.", 409);
  const exchange = new Bybit(account.environment, unseal(account));
  const permissions = await exchange.validateKey();
  if (permissions.accountId !== account.accountId) {
    throw new RequestError("The connected Bybit account has changed. Save its API key again in Trading settings.", 409);
  }
  if (!permissions.canTrade) {
    throw new RequestError("Set the saved Bybit key to Read-Write and enable Contract Order and Position permissions.", 409);
  }
  if (await exchange.marginMode() !== "ISOLATED_MARGIN") {
    throw new RequestError("Enable isolated margin on the connected Bybit Unified Trading Account.", 409);
  }
  await transaction(async (db) => {
    const latest = await bot(db, true);
    if (latest.generation !== config.generation) throw new RequestError("Bot settings changed. Try again.", 409);
    await setRunning(db, true);
  });
}

async function takeTrade(rawSymbol: unknown, reviewed: Record<string, unknown>) {
  if (typeof rawSymbol !== "string" || !symbols.includes(rawSymbol as Symbol)) {
    throw new RequestError("Choose a valid market to trade.");
  }
  const symbol = rawSymbol as Symbol;
  const config = await bot();
  if (!validSettings(config)) throw new RequestError("Run the trading migration to enable fixed risk settings.", 409);
  const account = (await accounts()).find(({ environment }) => environment === config.environment);
  if (!account) throw new RequestError("Save a Bybit API key in Trading settings first.", 409);

  const exchange = new Bybit(account.environment, unseal(account));
  const permissions = await exchange.validateKey();
  if (!permissions.canTrade) throw new RequestError("Bybit key requires trade permissions.", 409);
  if (await exchange.marginMode() !== "ISOLATED_MARGIN") throw new RequestError("Isolated margin is required.", 409);

  const [initialPosition, workingEntry] = await Promise.all([
    exchange.positions(symbol), exchange.hasWorkingEntry(symbol),
  ]);
  if (initialPosition.positions.length || workingEntry) {
    throw new RequestError(`An open position or working order already exists for ${symbol}.`, 409);
  }

  const { client } = tradingDatabase();
  const currentSignal = await client.currentSignal.findUnique({
    where: { environment_accountId_symbol: { environment: config.environment, accountId: account.accountId, symbol } },
  });
  if (!currentSignal) {
    throw new RequestError(`No recent signal found for ${symbol}.`, 404);
  }
  if ((reviewed.scope != null && reviewed.scope !== accountScope(config.environment, account.accountId)) ||
      (reviewed.candleClose != null && reviewed.candleClose !== currentSignal.candleClose.toISOString())) {
    throw new RequestError("Account or signal changed. Review the setup again.", 409);
  }
  const decision = currentSignal.decision as Decision | null;
  if (!decision || decision.action === "HOLD") {
    throw new RequestError(`No active trade setup for ${symbol}.`, 409);
  }

  const closeAt = currentSignal.candleClose.getTime();
  const strategyInterval = chartIntervals[1];
  const [instrument, balance, allTickers, candles] = await Promise.all([
    exchange.instrument(symbol),
    exchange.balance(true),
    exchange.tickers(symbol),
    exchange.candles(symbol, closeAt, undefined, strategyInterval),
  ]);
  const quote = allTickers.get(symbol);
  if (!quote) throw new RequestError("Market quote is missing.", 502);

  const computed = indicators(candles);
  const plan = orderPlan(decision, config, quote, computed.atr14, balance, instrument, 0, {
    candles,
    orderType: config.orderType,
  });
  if (typeof plan === "string") throw new RequestError(plan, 409);

  await exchange.setLeverage(symbol, config.leverage);
  const linkId = "tp-man-" + createHash("sha256")
    .update(`${config.environment}:${account.accountId}:${symbol}:${Date.now()}`).digest("hex").slice(0, 26);
  const cycle = { environment: config.environment as Environment, accountId: account.accountId, closeAt };
  await stageOrder(cycle, symbol, linkId, plan, { generation: config.generation, decision, snapshot: {} });

  const orderId = await exchange.createOrder(symbol, linkId, plan.params);
  await updateOrder(client, linkId, "Acknowledged", false, orderId);
  await recordSignal(client, cycle, symbol, "Submitted", "Order placed via Take Trade.", decision);
  return { orderId, setup: plan.setup };
}

export async function POST(request: NextRequest) {
  try {
    const origin = currentOrigin(request);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (request.headers.get("origin") !== origin.origin || (origin.protocol !== "https:" && !loopback)) {
      return json({ error: "Send controls from the dashboard over HTTPS or local loopback." }, 403);
    }
    if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Use JSON." }, 415);
    const raw = await request.text();
    if (raw.length > 4_096) return json({ error: "Request is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    } catch {
      return json({ error: "Invalid request." }, 400);
    }
    if (body.action === "login") {
      const secret = password();
      if (!secret) return json({ error: "Set a trading admin password of at least 24 characters." }, 503);
      if (typeof body.password !== "string" || !equal(body.password, secret)) {
        return json({ error: "Invalid dashboard password." }, 401);
      }
      const expiry = String(Date.now() + maxAge * 1000);
      const reply = json({ ok: true });
      reply.cookies.set(cookieName, `${expiry}.${signature(expiry, secret)}`,
        { httpOnly: true, sameSite: "strict", secure: origin.protocol === "https:", path: "/", maxAge });
      return reply;
    }
    if (!authorized(request)) return json({ error: "Sign in to manage the trading bot." }, 401);
    if (body.action === "dashboard-outbound-ip") return json(await dashboardOutboundIp());
    if (body.action === "key-ip-permissions") return json(await keyIpPermissions(body.environment));
    if (body.action === "logout") {
      const reply = json({ ok: true });
      reply.cookies.delete(cookieName);
      return reply;
    }
    if (body.action === "pause") await transaction((db) => setRunning(db, false));
    else if (body.action === "settings") await configure(body);
    else if (body.action === "start") await start(body.confirmEnvironment);
    else if (body.action === "take-trade") return json(await takeTrade(body.symbol, body));
    else return json({ error: "Unknown trading action." }, 400);
    return json({ ok: true });
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    if (error instanceof GeminiConfigError) return json({ error: error.message }, 409);
    if (error instanceof BybitError) return json({ error: error.message }, 422);
    if (error instanceof Error && /^(Use a Unified |Bybit |TRADING_ENCRYPTION_KEY)/.test(error.message)) {
      return json({ error: error.message }, 422);
    }
    return json({ error: "A dependency is unavailable. Check the trading worker, database, and Bybit connection." }, 503);
  }
}
