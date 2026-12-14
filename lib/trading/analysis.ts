import { intervalMs } from "./types.ts";
import type { Candle, Decision, Symbol } from "./types.ts";

export const historySize = 300;

export function closedCandles(rows: string[][], closeAt: number, minimum = 200, duration = intervalMs): Candle[] {
  const candles = rows.map(([start, open, high, low, close, volume]) => ({
    start: Number(start), open: Number(open), high: Number(high), low: Number(low), close: Number(close), volume: Number(volume),
  })).filter(({ start }) => start < closeAt).sort((a, b) => a.start - b.start).slice(-Math.max(historySize, minimum));
  if (candles.length < minimum || candles.some(({ start, open, high, low, close, volume }, index) =>
    start !== closeAt - (candles.length - index) * duration ||
    ![open, high, low, close].every((value) => Number.isFinite(value) && value > 0) ||
    high < Math.max(open, close) || low > Math.min(open, close) ||
    !Number.isFinite(volume) || volume < 0
  )) {
    throw new Error("Bybit has not published a complete series of closed candles.");
  }
  return candles;
}

export { indicators } from "./indicators.ts";

const actions = ["LONG", "SHORT", "HOLD"] as const;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

export function validateDecision(value: unknown, symbol: Symbol): Decision {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid analysis response.");
  const d = value as Decision;
  if (Object.keys(d).length !== 8 || d.symbol !== symbol || !actions.includes(d.action) ||
    !Number.isFinite(d.confidence) || d.confidence < 0 || d.confidence > 100 ||
    !positive(d.entry_price) || typeof d.reasoning !== "string" || !d.reasoning.trim() || d.reasoning.length > 600 ||
    (d.action === "HOLD"
      ? d.take_profit !== null || d.stop_loss !== null || d.risk_reward_ratio !== null
      : !positive(d.take_profit) || !positive(d.stop_loss) || !positive(d.risk_reward_ratio))) {
    throw new Error("The analysis did not meet the decision schema.");
  }
  return d;
}

const prompt = `You are an institutional-grade quantitative crypto derivatives analyst specializing in conservative,
capital-preserving 1-hour trend-following breakout momentum on Bybit USDT perpetuals (BTCUSDT, ETHUSDT, SOLUSDT).
You receive the last 50 closed 1-hour OHLCV candles, EMA 9/21/50/200, RSI 14, MACD, ATR 14, ADX 14
(adx14, previousAdx14, adxRising), the prior 20-hour Donchian channel (donchian20.high / donchian20.low),
volume and volume SMA, 4-hour higher-timeframe trend context (higher_timeframe_4h: close, ema21, ema50,
consecutiveAbove, consecutiveBelow, trend), is_weekday_utc, last and mark prices, current funding and
settled funding over the last 24 hours, open interest, and account positions for the symbol.

Default to HOLD. Only enter LONG or SHORT when higher-timeframe trend, breakout structure, expanding trend
strength, momentum, volatility limits, session filter, and volume all align.
Always output HOLD if any of these are true:
- has_open_position is true
- is_weekday_utc is false (Saturday/Sunday UTC entries are disabled to avoid thin weekend whipsaws)
- higher_timeframe_4h.trend is Neutral (4H EMA 21/50 alignment and 6 consecutive closed 4H candles = 24h on the same side of 4H EMA 50 are required)
- adx14 is below 22 or adxRising is false (choppy/sideways or decaying trend)
- 1.5 × atr14 exceeds 2.2% of entry price (excess volatility — do not clamp stops into noise)

LONG: is_weekday_utc is true, higher_timeframe_4h.trend is Bullish (4H EMA 21 > 4H EMA 50 and last 6 closed
4H candles closed above 4H EMA 50), 1H close breaks above donchian20.high, EMA 9 is above EMA 21, MACD histogram
is positive, RSI 14 is strictly between 50 and 75, ADX 14 is at least 22 and rising (adxRising is true),
volume is above volumeSma20, and 1.5 × ATR 14 is at most 2.2% of entry.
SHORT: is_weekday_utc is true, higher_timeframe_4h.trend is Bearish (4H EMA 21 < 4H EMA 50 and last 6 closed
4H candles closed below 4H EMA 50), 1H close breaks below donchian20.low, EMA 9 is below EMA 21, MACD histogram
is negative, RSI 14 is strictly between 25 and 50, ADX 14 is at least 22 and rising (adxRising is true),
volume is above volumeSma20, and 1.5 × ATR 14 is at most 2.2% of entry.
Place stop_loss at about 1.5× ATR 14 from entry (never enter if 1.5× ATR exceeds 2.2% of entry; stop must stay
strictly within the tighter of 2.2% of entry and 2× ATR 14, and within 25% of isolated trade margin at 10×
leverage; position size is capped at 0.75% account equity risk). Place take_profit at a minimum 2.0:1
reward-to-risk ratio (targeting 2.0× stop distance or nearby higher-timeframe support/resistance at or beyond 2.0R).

Evaluate both LONG and SHORT on every weekday 1-hour close using the breakout rules above. The optional
liquidation_reference shows MarginPad's largest estimated long and short liquidation clusters
by notional. Use these only as context for nearby price action. Ignore distant or missing levels.
Never wait for a level, require a sweep, trigger or veto a trade, or set entry, stop or target
based on the heatmap alone. Explain HOLD using the actual breakout, 4H trend, ADX, volatility, or weekend criteria.

Return one object for the supplied symbol. For HOLD, use the mark price as entry_price and null
for take_profit, stop_loss, and risk_reward_ratio. Give a concise one- or two-sentence technical
justification citing 4H trend, breakout structure, ADX, volatility, and momentum indicators. Confidence is a score from 0 to 100.`;

const nullableNumber = { type: ["number", "null"] };

export class GeminiConfigError extends Error {}

export function geminiConfig() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim().replace(/^models\//, "");
  if (!apiKey || !model) {
    throw new GeminiConfigError("Set GEMINI_API_KEY and GEMINI_MODEL for the web app and worker.");
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(model)) {
    throw new GeminiConfigError("GEMINI_MODEL must contain a Gemini model ID.");
  }
  return { apiKey, model };
}

type GeminiCandidate = {
  finishReason?: string;
  content?: { parts?: { text?: string; thought?: boolean }[] };
};

type GeminiResponse = {
  candidates?: GeminiCandidate[];
  promptFeedback?: { blockReason?: string };
};

const retryableFinishReasons = new Set(["MAX_TOKENS", "OTHER", "FINISH_REASON_UNSPECIFIED"]);
const reasonCode = (value: unknown) => typeof value === "string" && /^[A-Z0-9_]+$/.test(value) ? value : null;

function incompleteReason(data: GeminiResponse | null): { message: string; retryable: boolean } | null {
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const blockReason = reasonCode(data?.promptFeedback?.blockReason);
    if (blockReason) {
      return {
        message: `Gemini returned an incomplete or blocked analysis (blocked: ${blockReason}).`,
        retryable: blockReason === "OTHER",
      };
    }
    return { message: "Gemini returned an incomplete or blocked analysis (no candidate).", retryable: true };
  }
  if (candidate.finishReason !== "STOP") {
    const finishReason = reasonCode(candidate.finishReason);
    return {
      message: `Gemini returned an incomplete or blocked analysis (${finishReason ?? "missing finish reason"}).`,
      retryable: !finishReason || retryableFinishReasons.has(finishReason),
    };
  }
  if (!Array.isArray(candidate.content?.parts)) {
    return { message: "Gemini returned an incomplete or blocked analysis (missing content).", retryable: true };
  }
  return null;
}

export async function analyze(symbol: Symbol, snapshot: object): Promise<Decision> {
  const { apiKey, model } = geminiConfig();
  const properties = {
    symbol: { type: "string", enum: [symbol] }, action: { type: "string", enum: actions },
    confidence: { type: "number", minimum: 0, maximum: 100 }, entry_price: { type: "number" }, take_profit: nullableNumber,
    stop_loss: nullableNumber, risk_reward_ratio: nullableNumber, reasoning: { type: "string" },
  };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const payload = JSON.stringify({
    systemInstruction: { parts: [{ text: prompt }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify({ ...snapshot, symbol }) }] }],
    generationConfig: {
      // Omit maxOutputTokens so thinking models are not truncated before emitting JSON.
      responseMimeType: "application/json",
      responseJsonSchema: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) },
    },
  });
  const deadline = Date.now() + 60_000;
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeout = Math.min(40_000, deadline - Date.now());
    if (timeout <= 0) break;
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: payload,
    });
    if (!response.ok) throw new Error(`Gemini analysis failed (HTTP ${response.status}).`);
    const data: GeminiResponse | null = await response.json().catch(() => null);
    const problem = incompleteReason(data);
    if (problem) {
      if (attempt === 0 && problem.retryable && deadline - Date.now() > 5_000) continue;
      throw new Error(problem.message);
    }
    const output = data!.candidates![0].content!.parts!
      .filter((part) => !part?.thought && typeof part?.text === "string")
      .map((part) => part.text).join("");
    if (!output.trim()) {
      if (attempt === 0 && deadline - Date.now() > 5_000) continue;
      throw new Error("Gemini returned an incomplete or blocked analysis (empty output).");
    }
    let value: unknown;
    try {
      value = JSON.parse(output);
    } catch {
      throw new Error("Gemini returned invalid decision JSON.");
    }
    return validateDecision(value, symbol);
  }
  throw new Error("Gemini returned an incomplete or blocked analysis.");
}
