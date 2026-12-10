import { intervalMs } from "./types.ts";
import type { Candle, Decision, Symbol } from "./types.ts";

export const historySize = 300;

export function closedCandles(rows: string[][], closeAt: number, minimum = 200): Candle[] {
  const candles = rows.map(([start, open, high, low, close, volume]) => ({
    start: Number(start), open: Number(open), high: Number(high), low: Number(low), close: Number(close), volume: Number(volume),
  })).filter(({ start }) => start < closeAt).sort((a, b) => a.start - b.start).slice(-historySize);
  if (candles.length < minimum || candles.some(({ start, open, high, low, close, volume }, index) =>
    start !== closeAt - (candles.length - index) * intervalMs ||
    ![open, high, low, close].every((value) => Number.isFinite(value) && value > 0) ||
    high < Math.max(open, close) || low > Math.min(open, close) ||
    !Number.isFinite(volume) || volume < 0
  )) {
    throw new Error("Bybit has not published a complete series of closed candles.");
  }
  return candles;
}

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ema(values: number[], period: number) {
  let value = mean(values.slice(0, period));
  const weight = 2 / (period + 1);
  return [value, ...values.slice(period).map((price) => (value += (price - value) * weight))];
}

function wilder(values: number[], period: number) {
  return values.slice(period).reduce((previous, value) => (previous * (period - 1) + value) / period,
    mean(values.slice(0, period)));
}

export function indicators(candles: Candle[]) {
  const closes = candles.map(({ close }) => close);
  const changes = closes.slice(1).map((close, i) => close - closes[i]);
  const gain = wilder(changes.map((change) => Math.max(change, 0)), 14);
  const loss = wilder(changes.map((change) => Math.max(-change, 0)), 14);
  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const macd = slow.map((value, i) => fast[i + 14] - value);
  const line = macd.at(-1)!;
  const signal = ema(macd, 9).at(-1)!;
  const trueRanges = candles.slice(1).map(({ high, low }, i) =>
    Math.max(high - low, Math.abs(high - closes[i]), Math.abs(low - closes[i])));
  return {
    ema9: ema(closes, 9).at(-1)!, ema21: ema(closes, 21).at(-1)!, ema200: ema(closes, 200).at(-1)!,
    rsi14: loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss),
    macd: { line, signal, histogram: line - signal },
    atr14: wilder(trueRanges, 14),
    volumeSma20: mean(candles.slice(-20).map(({ volume }) => volume)),
  };
}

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

const prompt = `You are an institutional-grade quantitative crypto derivatives analyst specializing in 5-minute
price action and momentum scalping on Bybit USDT perpetuals (BTCUSDT, ETHUSDT, SOLUSDT).
You receive the last 50 closed 5-minute OHLCV candles, EMA 9/21/200, RSI 14, MACD, ATR 14, volume
and volume SMA, last and mark prices, current funding and settled funding over the last 24 hours, open interest,
and account positions for the symbol.

Default to HOLD. Only consider LONG or SHORT when trend structure, momentum, and volume align.
If has_open_position is true, always output HOLD.
LONG: Price holds intraday support or reclaims EMA 9/21, with bullish MACD, RSI strictly between
50 and 72, and above-average volume.
SHORT: Price rejects intraday resistance or breaks below EMA 9/21, with bearish MACD, RSI strictly
between 28 and 50, and above-average volume.
For regular entries, place stop_loss beyond the recent 5-minute swing structure with about a 1.5× ATR
buffer. Place take_profit at the next logical liquidity or structure level, with a minimum 1.5:1 reward to risk.

When liquidation_heatmap is an object, it describes an estimated short-liquidation level from before the
latest closed candle. Intensity measures relative concentration. For watching or breakout, consider only
regular LONG or HOLD. For rejected, assess a separate SHORT setup based on the sweep above the level
and the close back below it. Use the candle's rejection, momentum, and volume to score confidence.
Choose HOLD if the candles fail to support a reversal. For this SHORT, estimate entry at the current bid,
stop_loss one-quarter ATR above sweepHigh, and take_profit at referencePrice, the pre-sweep close.

Return one object for the supplied symbol. For HOLD, use the mark price as entry_price and null
for take_profit, stop_loss, and risk_reward_ratio. Give a concise one- or two-sentence technical
justification citing price structure and indicators. Confidence is a score from 0 to 100.`;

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

export async function analyze(symbol: Symbol, snapshot: object): Promise<Decision> {
  const { apiKey, model } = geminiConfig();
  const properties = {
    symbol: { type: "string", enum: [symbol] }, action: { type: "string", enum: actions },
    confidence: { type: "number", minimum: 0, maximum: 100 }, entry_price: { type: "number" }, take_profit: nullableNumber,
    stop_loss: nullableNumber, risk_reward_ratio: nullableNumber, reasoning: { type: "string" },
  };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(40_000),
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify({ ...snapshot, symbol }) }] }],
      generationConfig: {
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
        responseJsonSchema: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) },
      },
    }),
  });
  if (!response.ok) throw new Error(`Gemini analysis failed (HTTP ${response.status}).`);
  const data: { candidates?: GeminiCandidate[] } | null = await response.json().catch(() => null);
  const candidate = data?.candidates?.[0];
  if (candidate?.finishReason !== "STOP" || !Array.isArray(candidate.content?.parts)) {
    throw new Error("Gemini returned an incomplete or blocked analysis.");
  }
  const output = candidate.content.parts.filter((part) => !part?.thought && typeof part?.text === "string")
    .map((part) => part.text).join("");
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    throw new Error("Gemini returned invalid decision JSON.");
  }
  return validateDecision(value, symbol);
}
