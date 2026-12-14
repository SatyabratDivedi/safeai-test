import assert from "node:assert/strict";
import test from "node:test";
import { analyze, closedCandles, indicators, validateDecision } from "../lib/trading/analysis.ts";
import { createTradeSetup } from "../lib/trading/setup.ts";
import { liquidationMap } from "../lib/trading/liquidation.ts";
import { orderPlan, validSettings } from "../lib/trading/risk.ts";
import { Bybit, BybitError } from "../lib/trading/bybit.ts";
import type { Instrument } from "../lib/trading/bybit.ts";
import { higherTimeframeTrend } from "../lib/trading/indicators.ts";
import { defaults, intervalMs, isWeekdayUtc, strategyIntervalMs } from "../lib/trading/types.ts";
import type { Decision } from "../lib/trading/types.ts";
import { analyzeMarket, eligibleClose, eligibleHeatmapStart, HeatmapCaptures } from "../lib/trading/worker.ts";

const closeAt = 300 * strategyIntervalMs;
const rows = Array.from({ length: 301 }, (_, i) =>
  [(closeAt - i * strategyIntervalMs).toString(), "100", "101", "99", "100", "10"]);

test("the scheduler waits three seconds and does not process late closes", () => {
  assert.equal(eligibleClose(closeAt + 2_999), null);
  assert.equal(eligibleClose(closeAt + 3_000), closeAt);
  assert.equal(eligibleClose(closeAt + 26_000), null);
  assert.equal(eligibleClose(closeAt + strategyIntervalMs + 3_000), closeAt + strategyIntervalMs);
});

test("the worker opens its heatmap capture window 15 seconds before the candle closes", () => {
  assert.equal(eligibleHeatmapStart(closeAt - 15_001), null);
  assert.equal(eligibleHeatmapStart(closeAt - 15_000), closeAt);
  assert.equal(eligibleHeatmapStart(closeAt - 1), closeAt);
  assert.equal(eligibleHeatmapStart(closeAt), null);
});

test("analysis excludes the active candle and validates continuity before calculating indicators", () => {
  const candles = closedCandles(rows, closeAt, 200, strategyIntervalMs);
  assert.equal(candles.length, 300);
  assert.equal(candles.at(-1)?.start, closeAt - strategyIntervalMs);
  assert.deepEqual(indicators(candles), {
    ema9: 100, ema21: 100, ema50: 100, ema200: 100, rsi14: 50, atr14: 2, adx14: 0,
    previousAdx14: 0, adxRising: false,
    donchian20: { high: 101, low: 99 },
    macd: { line: 0, signal: 0, histogram: 0 }, volumeSma20: 10,
  });
  assert.throws(() => closedCandles(rows.filter((_, i) => i !== 4), closeAt, 200, strategyIntervalMs), /complete series/);
  assert.throws(() => closedCandles(rows.slice(0, 101), closeAt, 200, strategyIntervalMs), /complete series/);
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

test("MarginPad uses the keyless cluster feed and rejects data that was unavailable before candle close", async (t) => {
  const start = closeAt - intervalMs;
  let observedAt = start - 10_000;
  t.mock.method(Date, "now", () => observedAt);
  const data = {
    updatedAt: start - 12_000,
    clusters: [{ price: 101, side: "short", est_notional: 5 },
      { price: 103, side: "long", est_notional: 500 }, { price: 105, side: "short_liquidated", est_notional: 80 }],
  };
  let upstream: unknown = data;
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    assert.equal(url.href, "https://marginpad.io/api/v1/clusters?symbol=BTC");
    assert.equal(options.headers, undefined);
    return Response.json(upstream, { status });
  });
  const load = () => liquidationMap("BTCUSDT", start);
  assert.deepEqual((await load()).peaks, {
    long: { price: 103, intensity: 500 }, short: { price: 105, intensity: 80 },
  });
  upstream = { ...data, updatedAt: start - intervalMs - 1 };
  await assert.rejects(load(), /fresh snapshot/);
  upstream = { ...data, updatedAt: start };
  await assert.rejects(load(), /fresh snapshot/);
  upstream = data;
  observedAt = start;
  await assert.rejects(load(), /before the five-minute candle/);
  observedAt = start - 10_000;
  upstream = { ...data, clusters: [{ price: 0, side: "short", est_notional: 80 }] };
  await assert.rejects(load(), /invalid heatmap cluster/);
  upstream = { ...data, clusters: [] };
  assert.deepEqual((await load()).levels, []);
  status = 429;
  await assert.rejects(load(), /HTTP 429/);
});

test("MarginPad retries a temporary outage only while a pre-close capture is possible", async (t) => {
  let now = closeAt - 15_000;
  t.mock.method(Date, "now", () => now);
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  request.mock.mockImplementationOnce(async () => Response.json({ updatedAt: now, clusters: [] }), 1);
  const load = () => liquidationMap("BTCUSDT", closeAt);
  assert.deepEqual((await load()).peaks, { long: null, short: null });
  assert.equal(request.mock.callCount(), 2);
  now = closeAt - 500;
  await assert.rejects(load(), /HTTP 503/);
  assert.equal(request.mock.callCount(), 3);
  now = closeAt;
  await assert.rejects(load(), /before the five-minute candle/);
  assert.equal(request.mock.callCount(), 3);
});

test("the worker evaluates scalps with distant peaks, missing data or a failed refresh", async t => {
  const previous = process.env;
  process.env = { ...previous, GEMINI_API_KEY: "test", GEMINI_MODEL: "example-flash" };
  t.after(() => { process.env = previous; });
  const exchange = new Bybit("testnet", { key: "test", secret: "test" });
  t.mock.method(exchange, "candles", async () => closedCandles(rows, closeAt, 200, strategyIntervalMs));
  t.mock.method(exchange, "tickers", async () => new Map([["BTCUSDT", quote]]));
  t.mock.method(exchange, "positions", async () => ({ positions: [] }));
  t.mock.method(exchange, "funding24h", async () => ({ rate: 0, settlements: 3 }));
  t.mock.method(exchange, "openInterest", async () => ({ value: 100, timestamp: Date.now() }));
  const heatmaps = new HeatmapCaptures();
  let now = closeAt - 15_000;
  t.mock.method(Date, "now", () => now);
  let reply: Decision = decision;
  let fail = false;
  let input: unknown;
  t.mock.method(globalThis, "fetch", async (url: URL | string, options: RequestInit) => {
    if (url instanceof URL && url.hostname === "marginpad.io") {
      if (fail) return new Response(null, { status: 429 });
      return Response.json({ updatedAt: now, clusters: [
        { price: 95, side: "long", est_notional: 400 }, { price: 99, side: "long", est_notional: 50 },
        { price: 106, side: "short", est_notional: 500 },
      ] });
    }
    const body = JSON.parse(String(options.body));
    input = JSON.parse(body.contents[0].parts[0].text).liquidation_reference;
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(reply) }] } }] });
  });
  const run = async (time: number) => {
    const result = await analyzeMarket(exchange, time, "BTCUSDT", heatmaps);
    assert.deepEqual(result.decision, reply);
    assert.deepEqual(result.snapshot.liquidation_reference, input);
  };
  await run(closeAt - strategyIntervalMs);
  assert.equal(input, undefined);
  await heatmaps.capture(closeAt);
  now = closeAt + 3_000;
  await run(closeAt);
  assert.deepEqual(input, { updatedAt: closeAt - 15_000, peaks: {
    long: { price: 95, intensity: 400 }, short: { price: 106, intensity: 500 },
  } });
  reply = { ...decision, action: "SHORT", take_profit: 97, stop_loss: 101, reasoning: "Bearish momentum." };
  await run(closeAt);
  reply = { ...decision, action: "HOLD", take_profit: null, stop_loss: null, risk_reward_ratio: null,
    reasoning: "Volume is below average." };
  await run(closeAt);
  fail = true;
  now = closeAt + strategyIntervalMs - 15_000;
  await heatmaps.capture(closeAt + strategyIntervalMs);
  now = closeAt + strategyIntervalMs + 3_000;
  reply = decision;
  await run(closeAt + strategyIntervalMs);
  assert.equal(input, undefined);
});

test("a momentum short retains risk checks and full position protections", async (t) => {
  const current = { ...quote, bid: 104.5, ask: 104.51, last: 104.5, mark: 104.5 };
  const short: Decision = { ...decision, action: "SHORT", entry_price: 104.5,
    take_profit: 100, stop_loss: 105.4, risk_reward_ratio: 5, reasoning: "Bearish momentum." };
  assert.match(String(orderPlan(short, defaults, current, 0.2, wallet, instrument, 0)), /ATR/);
  assert.match(String(orderPlan({ ...short, confidence: 74 }, defaults, current, 0.8, wallet, instrument, 0)), /Confidence/);
  const plan = orderPlan(short, defaults, current, 0.8, wallet, instrument, 0);
  if (typeof plan === "string") assert.fail(plan);

  t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    assert.equal(url.href, "https://api-testnet.bybit.com/v5/order/create");
    const body = JSON.parse(String(options.body));
    assert.equal(body.side, "Sell");
    assert.equal(body.takeProfit, "100.00");
    assert.equal(body.stopLoss, "105.40");
    assert.equal(body.tpslMode, "Full");
    assert.equal(body.tpTriggerBy, "MarkPrice");
    assert.equal(body.slTriggerBy, "MarkPrice");
    assert.equal(body.timeInForce, "IOC");
    return Response.json({ retCode: 0, result: { orderId: "mock-order", orderLinkId: body.orderLinkId } });
  });
  const exchange = new Bybit("testnet", { key: "example-key", secret: "example-key-secret" });
  assert.equal(await exchange.createOrder("BTCUSDT", "mock-short", plan.params), "mock-order");
});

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
  let finishReason: string | undefined = "STOP";
  let answer = json;
  let status = 200;
  let customBody: object | null = null;
  let nextFinishReasons: string[] = [];
  const request = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/example-flash:generateContent");
    assert.equal(new Headers(options.headers).get("x-goog-api-key"), "example-key");
    const body = JSON.parse(String(options.body));
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text), { ...snapshot, symbol: "BTCUSDT" });
    assert.equal(body.generationConfig.maxOutputTokens, undefined);
    assert.equal(body.generationConfig.responseMimeType, "application/json");
    const schema = body.generationConfig.responseJsonSchema;
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, Object.keys(decision));
    assert.deepEqual(schema.properties.stop_loss.type, ["number", "null"]);
    if (customBody) return Response.json(customBody, { status });
    const reason = nextFinishReasons.shift() ?? finishReason;
    return Response.json({ candidates: [{ finishReason: reason, content: { parts: [
      { thought: true, text: "Internal thought" }, { text: answer.slice(0, 10) }, { text: answer.slice(10) },
    ] } }] }, { status });
  });
  assert.deepEqual(await analyze("BTCUSDT", snapshot), hold);
  nextFinishReasons = ["OTHER", "STOP"];
  assert.deepEqual(await analyze("BTCUSDT", snapshot), hold);
  finishReason = "MAX_TOKENS";
  await assert.rejects(analyze("BTCUSDT", snapshot), /incomplete or blocked analysis \(MAX_TOKENS\)/);
  customBody = { promptFeedback: { blockReason: "SAFETY" } };
  await assert.rejects(analyze("BTCUSDT", snapshot), /incomplete or blocked analysis \(blocked: SAFETY\)/);
  customBody = { candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "Only thought" }] } }] };
  await assert.rejects(analyze("BTCUSDT", snapshot), /incomplete or blocked analysis \(empty output\)/);
  customBody = null;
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
  assert.equal(request.mock.callCount(), 11);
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
    unrealisedPnl: "-1.25", takeProfit: "2400", stopLoss: "", leverage: "10", positionIM: "125",
    positionMM: "6.25", markPrice: "2502.5", breakEvenPrice: "2497.5", liqPrice: "2735" };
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
    positions: [{ side: "Short", size: 0.5, entry: 2500, unrealizedPnl: -1.25, takeProfit: 2400, stopLoss: null,
      leverage: 10, initialMargin: 125, maintenanceMargin: 6.25, markPrice: 2502.5,
      breakEvenPrice: 2497.5, liquidationPrice: 2735 }],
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

test("limit orders are sized below the 0.75% wallet risk cap and only use available isolated margin", () => {
  const plan = orderPlan(decision, defaults, quote, 1, wallet, instrument, 0);
  if (typeof plan === "string") assert.fail(plan);
  assert.equal(plan.params.timeInForce, "IOC");
  assert.equal(plan.params.takeProfit, "103.00");
  assert.equal(plan.params.stopLoss, "99.00");
  assert.equal(defaults.leverage, 10);
  assert.equal(defaults.riskPercent, 0.75);
  assert.equal(validSettings({ ...defaults, leverage: 5 }), false);
  assert.equal(validSettings({ ...defaults, riskPercent: 2.5 }), false);
  const margin = Number(plan.params.qty) * Number(plan.params.price) / defaults.leverage;
  assert.ok(margin > 0 && margin <= 100);
  assert.ok(plan.estimatedRisk > 0 && plan.estimatedRisk <= wallet.equity * 0.0075);
  assert.ok(plan.estimatedRisk <= margin * 0.25);
  assert.ok(plan.reservedMargin > margin); // fees
  // Tight stop hits the 10% margin ceiling rather than exceeding 10× isolated margin.
  const tightStop = orderPlan({ ...decision, stop_loss: 99.6, take_profit: 101 }, defaults, quote, 0.5, wallet, instrument, 0);
  if (typeof tightStop === "string") assert.fail(tightStop);
  assert.equal(Number(tightStop.params.qty) * Number(tightStop.params.price) / defaults.leverage, 100);
  const lowerEquity = orderPlan(decision, defaults, quote, 1, { ...wallet, equity: 500 }, instrument, 0);
  if (typeof lowerEquity === "string") assert.fail(lowerEquity);
  assert.ok(lowerEquity.estimatedRisk <= 500 * 0.0075);
  assert.ok(Number(lowerEquity.params.qty) < Number(plan.params.qty));
  assert.match(String(orderPlan(decision, defaults, quote, 1, wallet, { ...instrument, maxLeverage: 9 }, 0)), /maximum/);
  assert.match(String(orderPlan(decision, defaults, quote, 1.6, wallet, instrument, 0)), /Volatility is too high/);
  assert.ok(plan.rewardRisk >= 2);
  assert.match(String(orderPlan({ ...decision, take_profit: 101.8, stop_loss: 99 }, defaults, quote, 1, wallet, instrument, 0)), /below 2\.0/);
  const restricted = orderPlan(decision, defaults, quote, 1, { ...wallet, available: 50 }, instrument, 48);
  if (typeof restricted === "string") assert.fail(restricted);
  assert.ok(restricted.reservedMargin <= 2);
  assert.match(String(orderPlan(decision, defaults, quote, 1, wallet, instrument, 1_000)), /No usable/);
});

test("both sides reject a stop above the margin loss cap after fees and slippage", () => {
  const long = { ...decision, stop_loss: 97.7, take_profit: 105 };
  const short = { ...decision, action: "SHORT" as const, stop_loss: 102.3, take_profit: 95 };
  for (const proposal of [long, short]) {
    assert.match(String(orderPlan(proposal, defaults, quote, 2, wallet, instrument, 0)), /25% of trade margin/);
  }
});

test("fresh market sizing enforces the short bracket, ATR stop, 0.75% risk cap and recalculated reward-to-risk", () => {
  const short: Decision = { ...decision, action: "SHORT", take_profit: 96, stop_loss: 100.8 };
  const settings = { ...defaults, orderType: "Market" as const };
  const plan = orderPlan(short, settings, quote, 0.75, wallet, instrument, 0);
  if (typeof plan === "string") assert.fail(plan);
  assert.equal(plan.params.side, "Sell");
  assert.equal(plan.params.timeInForce, undefined);
  assert.ok(plan.sizingEntry < quote.bid);
  const margin = Number(plan.params.qty) * plan.sizingEntry / defaults.leverage;
  assert.ok(margin > 0 && margin <= 100);
  assert.ok(plan.estimatedRisk > 0 && plan.estimatedRisk <= wallet.equity * 0.0075);
  assert.ok(plan.estimatedRisk <= margin * 0.25);
  assert.match(String(orderPlan(short, settings, quote, 0.1, wallet, instrument, 0)), /ATR/);
  assert.match(String(orderPlan(short, settings, quote, 1.6, wallet, instrument, 0)), /Volatility is too high/);
  assert.match(String(orderPlan({ ...short, take_profit: 99.2, risk_reward_ratio: 9 },
    settings, quote, 1, wallet, instrument, 0)), /reward-to-risk/);
  assert.match(String(orderPlan({ ...short, confidence: 74 }, settings, quote, 1, wallet, instrument, 0)), /Confidence/);
  assert.match(String(orderPlan({ ...short, stop_loss: 99 }, settings, quote, 1, wallet, instrument, 0)), /bracket/);
});

test("4H trend requires EMA 21/50 alignment and 6 consecutive closed 4H bars, and weekday check filters weekends", () => {
  const mk = (closes: number[]) => closes.map((close, i) => ({
    start: i * 4 * strategyIntervalMs, open: close, high: close + 0.5, low: close - 0.5, close, volume: 10,
  }));
  // Steady downtrend followed by a single bounce candle above EMA 50 must remain Neutral (not Bullish).
  const oneBarFlip = Array.from({ length: 100 }, (_, i) => (i < 99 ? 120 - i * 0.2 : 112));
  const flipTrend = higherTimeframeTrend(mk(oneBarFlip));
  assert.ok(flipTrend.close > flipTrend.ema50);
  assert.equal(flipTrend.consecutiveAbove, 1);
  assert.equal(flipTrend.trend, "Neutral");

  // Sustained uptrend keeps EMA 21 > EMA 50 and >= 6 consecutive bars above EMA 50.
  const sustainedBull = Array.from({ length: 100 }, (_, i) => 100 + i * 0.3);
  const bullTrend = higherTimeframeTrend(mk(sustainedBull));
  assert.equal(bullTrend.trend, "Bullish");
  assert.equal(bullTrend.consecutiveAbove, 6);
  assert.ok(bullTrend.ema21 > bullTrend.ema50);

  // Weekday UTC filter allows Mon-Fri and rejects Sat-Sun.
  assert.equal(isWeekdayUtc(Date.UTC(2026, 2, 1, 2, 0)), false);  // Sun Mar 1, 2026
  assert.equal(isWeekdayUtc(Date.UTC(2026, 1, 28, 22, 0)), false); // Sat Feb 28, 2026
  assert.equal(isWeekdayUtc(Date.UTC(2026, 2, 2, 0, 0)), true);   // Mon Mar 2, 2026
  assert.equal(isWeekdayUtc(Date.UTC(2026, 2, 6, 23, 0)), true);  // Fri Mar 6, 2026
});

test("trade setup generates trade score, position, stop loss, and TP targets including liquidity pool", () => {
  const shortDecision: Decision = {
    symbol: "BTCUSDT", action: "SHORT", confidence: 85, entry_price: 47300,
    take_profit: 46900, stop_loss: 48050, risk_reward_ratio: 1.8,
    reasoning: "Rejection at resistance flip zone.",
  };
  const setup = createTradeSetup(shortDecision, {
    orderType: "Limit",
    liquidation_reference: {
      peaks: {
        long: { price: 45650, intensity: 500000 },
        short: null,
      },
    },
  });
  assert.ok(setup);
  assert.equal(setup.title, "🔻 Bitcoin Short Trade Setup");
  assert.equal(setup.score, 8.5);
  assert.equal(setup.scoreRating, "good to trade.");
  assert.equal(setup.scoreText, "Trade score: 8.5 / 10, good to trade.");
  assert.equal(setup.entry, 47300);
  assert.equal(setup.entryType, "limit order");
  assert.match(setup.entryZone, /flip zone/);
  assert.equal(setup.stopLoss, 48050);
  assert.equal(setup.targets.length, 4);
  assert.equal(setup.targets[0].level, "TP1");
  assert.equal(setup.targets[0].price, 46900);
  assert.match(setup.targets[0].description, /Move your SL to entry/);
  assert.equal(setup.targets[1].level, "TP2");
  assert.equal(setup.targets[2].level, "TP3");
  assert.equal(setup.targets[3].level, "TP4");
  assert.equal(setup.targets[3].isLiquidityPool, true);
  assert.equal(setup.targets[3].price, 45650);
  assert.match(setup.targets[3].description, /liquidity pool/i);
  assert.match(setup.rawText, /🔻 Bitcoin Short Trade Setup/);
  assert.match(setup.rawText, /⭐ Trade score: 8.5 \/ 10, good to trade\./);
  assert.match(setup.rawText, /🎯 Entry: 47,300 \(limit order\)/);
  assert.match(setup.rawText, /❌ Stop loss: 48,050\./);
  assert.match(setup.rawText, /✅ TP1: 46,900\./);
  assert.match(setup.rawText, /🏁 TP4: 45,650\./);

  assert.equal(createTradeSetup({ ...shortDecision, action: "HOLD" }), null);
});
