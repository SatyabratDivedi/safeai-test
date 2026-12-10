import assert from "node:assert/strict";
import test from "node:test";
import { analyze, closedCandles, indicators, validateDecision } from "../lib/trading/analysis.ts";
import { orderPlan } from "../lib/trading/risk.ts";
import { Bybit, BybitError } from "../lib/trading/bybit.ts";
import type { Instrument } from "../lib/trading/bybit.ts";
import { defaults, intervalMs } from "../lib/trading/types.ts";
import type { Decision } from "../lib/trading/types.ts";
import { eligibleClose } from "../lib/trading/worker.ts";

const closeAt = 300 * intervalMs;
const rows = Array.from({ length: 301 }, (_, i) =>
  [(closeAt - i * intervalMs).toString(), "100", "101", "99", "100", "10"]);

test("the scheduler waits three seconds and does not process late closes", () => {
  assert.equal(eligibleClose(closeAt + 2_999), null);
  assert.equal(eligibleClose(closeAt + 3_000), closeAt);
  assert.equal(eligibleClose(closeAt + 26_000), null);
  assert.equal(eligibleClose(closeAt + intervalMs + 3_000), closeAt + intervalMs);
});

test("analysis excludes the active candle and validates continuity before calculating indicators", () => {
  const candles = closedCandles(rows, closeAt);
  assert.equal(candles.length, 300);
  assert.equal(candles.at(-1)?.start, closeAt - intervalMs);
  assert.deepEqual(indicators(candles), {
    ema9: 100, ema21: 100, ema200: 100, rsi14: 50, atr14: 2, macd: { line: 0, signal: 0, histogram: 0 }, volumeSma20: 10,
  });
  assert.throws(() => closedCandles(rows.filter((_, i) => i !== 4), closeAt), /complete series/);
  assert.throws(() => closedCandles(rows.slice(0, 101), closeAt), /complete series/);
});

const decision: Decision = {
  symbol: "BTCUSDT", action: "LONG", confidence: 82, entry_price: 100, take_profit: 103, stop_loss: 99,
  risk_reward_ratio: 3, reasoning: "Price reclaimed short-term EMAs on above-average volume.",
};
const quote = {
  last: 100, mark: 100, bid: 99.99, ask: 100.01,
  change24h: 0, fundingRate: 0, fundingIntervalHours: 8, openInterest: 1,
};
const wallet = { equity: 1_000, wallet: 1_000, available: 1_000 };
const instrument: Instrument = {
  tickSize: "0.01", qtyStep: "0.001", minQty: 0.001, maxQty: 1_000, maxMarketQty: 500, minNotional: 5,
  minPrice: 0.01, maxPrice: 1_000_000, maxLeverage: 100,
};

test("strict decisions reject missing protections, wrong symbols and invalid confidence", () => {
  assert.deepEqual(validateDecision(decision, "BTCUSDT"), decision);
  assert.throws(() => validateDecision(decision, "ETHUSDT"));
  assert.throws(() => validateDecision({ ...decision, action: "HOLD" }, "BTCUSDT"));
  assert.throws(() => validateDecision({ ...decision, confidence: 101 }, "BTCUSDT"));
  assert.throws(() => validateDecision({ ...decision, stop_loss: null }, "BTCUSDT"));
});

test("Gemini uses the configured key and model and validates structured decision responses", async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.GEMINI_MODEL;
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
  });
  process.env.GEMINI_API_KEY = " example-key ";
  process.env.GEMINI_MODEL = " models/example-flash ";
  const snapshot = { candles: [{ close: 100 }] };
  const hold = { ...decision, action: "HOLD", take_profit: null, stop_loss: null, risk_reward_ratio: null };
  const json = JSON.stringify(hold);
  let finishReason = "STOP";
  let answer = json;
  let status = 200;
  const request = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/example-flash:generateContent");
    assert.equal(new Headers(options.headers).get("x-goog-api-key"), "example-key");
    const body = JSON.parse(String(options.body));
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text), { ...snapshot, symbol: "BTCUSDT" });
    assert.equal(body.generationConfig.responseMimeType, "application/json");
    const schema = body.generationConfig.responseJsonSchema;
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, Object.keys(decision));
    assert.deepEqual(schema.properties.stop_loss.type, ["number", "null"]);
    return Response.json({ candidates: [{ finishReason, content: { parts: [
      { thought: true, text: "Internal thought" }, { text: answer.slice(0, 10) }, { text: answer.slice(10) },
    ] } }] }, { status });
  });
  assert.deepEqual(await analyze("BTCUSDT", snapshot), hold);
  finishReason = "MAX_TOKENS";
  await assert.rejects(analyze("BTCUSDT", snapshot), /incomplete or blocked/);
  finishReason = "STOP";
  answer = "{";
  await assert.rejects(analyze("BTCUSDT", snapshot), /invalid decision JSON/);
  answer = JSON.stringify({ ...hold, symbol: "ETHUSDT" });
  await assert.rejects(analyze("BTCUSDT", snapshot), /did not meet the decision schema/);
  status = 429;
  await assert.rejects(analyze("BTCUSDT", snapshot), /HTTP 429/);
  delete process.env.GEMINI_MODEL;
  await assert.rejects(analyze("BTCUSDT", snapshot), /GEMINI_API_KEY and GEMINI_MODEL/);
  process.env.GEMINI_MODEL = "https://example.com/model";
  await assert.rejects(analyze("BTCUSDT", snapshot), /Gemini model ID/);
  assert.equal(request.mock.callCount(), 5);
});

test("Bybit reports bound, unrestricted, and unavailable IP permissions for the saved key", async (t) => {
  const addresses = ["192.0.2.10", "198.51.100.8"];
  let ips: unknown = addresses;
  let retCode = 0;
  t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    assert.equal(url.href, "https://api-testnet.bybit.com/v5/user/query-api");
    assert.equal(new Headers(options.headers).get("x-bapi-api-key"), "example-key");
    return Response.json({ retCode, result: {
      uta: 1, readOnly: 0, userID: 123, permissions: { ContractTrade: ["Order", "Position"] }, ips,
    } });
  });
  const exchange = new Bybit("testnet", { key: "example-key", secret: "example-key-secret" });
  assert.deepEqual(await exchange.validateKey(), { accountId: "123", canTrade: true, allowedIps: addresses });
  for (const unrestricted of [["*"], []]) {
    ips = unrestricted;
    assert.deepEqual((await exchange.validateKey()).allowedIps, []);
  }
  for (const unavailable of [undefined, [0], ["*", ...addresses]]) {
    ips = unavailable;
    assert.equal((await exchange.validateKey()).allowedIps, null);
  }
  retCode = 10010;
  await assert.rejects(exchange.validateKey(), (error) =>
    error instanceof BybitError && error.code === 10010 && /outside the key’s allowlist/.test(error.message));
});

test("Bybit follows position cursors and reads flat and open positions for the requested market", async (t) => {
  const flat = { symbol: "ETHUSDT", positionIdx: 0, autoAddMargin: 0, size: "0", side: "",
    avgPrice: "0", unrealisedPnl: "0", takeProfit: "", stopLoss: "" };
  const short = { ...flat, positionIdx: 2, autoAddMargin: 1, size: "0.5", side: "Sell", avgPrice: "2500",
    unrealisedPnl: "-1.25", takeProfit: "2400", stopLoss: "" };
  const cursor = "ETHUSDT,next+page";
  let first = { list: [flat], nextPageCursor: cursor };
  let second: typeof first = { list: [], nextPageCursor: "" };
  const cursors: Array<string | null> = [];
  t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    assert.equal(url.origin, "https://api-testnet.bybit.com");
    assert.equal(url.pathname, "/v5/position/list");
    assert.equal(options.method, "GET");
    assert.equal(url.searchParams.get("category"), "linear");
    assert.equal(url.searchParams.get("symbol"), "ETHUSDT");
    const requestedCursor = url.searchParams.get("cursor");
    cursors.push(requestedCursor);
    assert.ok(requestedCursor === null || requestedCursor === cursor);
    return Response.json({ retCode: 0, result: requestedCursor ? second : first });
  });
  const exchange = new Bybit("testnet", { key: "example-key", secret: "example-key-secret" });
  assert.deepEqual(await exchange.positions("ETHUSDT"), { positions: [], oneWay: true, autoAddMargin: false });

  first = { list: [{ ...flat, positionIdx: 1 }], nextPageCursor: cursor };
  second = { list: [short], nextPageCursor: "" };
  assert.deepEqual(await exchange.positions("ETHUSDT"), {
    positions: [{ side: "Short", size: 0.5, entry: 2500, unrealizedPnl: -1.25, takeProfit: 2400, stopLoss: null }],
    oneWay: false, autoAddMargin: true,
  });
  assert.deepEqual(cursors, [null, cursor, null, cursor]);
});

test("Bybit position reads reject malformed pages, wrong symbols and repeated cursors", async (t) => {
  const flat = { symbol: "ETHUSDT", positionIdx: 0, autoAddMargin: 0, size: "0" };
  let result: unknown = { list: [] };
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ retCode: 0, result }));
  const exchange = new Bybit("testnet", { key: "example-key", secret: "example-key-secret" });
  assert.deepEqual(await exchange.positions("ETHUSDT"), { positions: [], oneWay: false, autoAddMargin: false });

  result = { list: {} };
  await assert.rejects(exchange.positions("ETHUSDT"), /invalid position list/);
  result = { list: [{ ...flat, symbol: "BTCUSDT" }] };
  await assert.rejects(exchange.positions("ETHUSDT"), /unexpected market/);
  result = { list: [flat], nextPageCursor: 42 };
  await assert.rejects(exchange.positions("ETHUSDT"), /invalid position cursor/);
  result = { list: [flat], nextPageCursor: "repeated" };
  const calls = request.mock.callCount();
  await assert.rejects(exchange.positions("ETHUSDT"), /position cursor did not advance/);
  assert.equal(request.mock.callCount() - calls, 2);
});

test("limit orders are sized below the wallet risk cap and only use available isolated margin", () => {
  const plan = orderPlan(decision, defaults, quote, 1, wallet, instrument, 0);
  if (typeof plan === "string") assert.fail(plan);
  assert.equal(plan.params.timeInForce, "IOC");
  assert.equal(plan.params.takeProfit, "103.00");
  assert.equal(plan.params.stopLoss, "99.00");
  assert.ok(plan.estimatedRisk > 0 && plan.estimatedRisk <= 10);
  assert.ok(plan.rewardRisk >= 1.5);
  const restricted = orderPlan(decision, defaults, quote, 1, { ...wallet, available: 50 }, instrument, 48);
  if (typeof restricted === "string") assert.fail(restricted);
  assert.ok(restricted.reservedMargin <= 2);
  assert.match(String(orderPlan(decision, defaults, quote, 1, wallet, instrument, 1_000)), /No usable/);
});

test("fresh market sizing enforces the short bracket, ATR stop and recalculated reward-to-risk", () => {
  const short: Decision = { ...decision, action: "SHORT", take_profit: 96, stop_loss: 100.8 };
  const settings = { ...defaults, orderType: "Market" as const };
  const plan = orderPlan(short, settings, quote, 0.75, wallet, instrument, 0);
  if (typeof plan === "string") assert.fail(plan);
  assert.equal(plan.params.side, "Sell");
  assert.equal(plan.params.timeInForce, undefined);
  assert.ok(plan.sizingEntry < quote.bid);
  assert.ok(plan.estimatedRisk <= 10);
  assert.match(String(orderPlan(short, settings, quote, 0.1, wallet, instrument, 0)), /ATR/);
  assert.match(String(orderPlan({ ...short, take_profit: 99.2, risk_reward_ratio: 9 },
    settings, quote, 1, wallet, instrument, 0)), /reward-to-risk/);
  assert.match(String(orderPlan({ ...short, confidence: 74 }, settings, quote, 1, wallet, instrument, 0)), /Confidence/);
  assert.match(String(orderPlan({ ...short, stop_loss: 99 }, settings, quote, 1, wallet, instrument, 0)), /bracket/);
});
