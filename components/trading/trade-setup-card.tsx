"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { Check, Clock3, Copy, Minus, X } from "lucide-react";
import { maxStopPercent, minAdxTrend, minRewardRisk, isWeekdayUtc, type WorkerEvent } from "../../lib/trading/types";
import { createTradeSetup } from "../../lib/trading/setup";
import { money, signed } from "./format";

export function TradeSetupCard({
  event,
  available,
  trade,
}: {
  event: WorkerEvent;
  available?: number | null;
  trade?: () => void;
}) {
  const { decision: d, context: c, plan, status, detail, symbol } = event;
  const [copied, setCopied] = useState("");
  const long = d?.action === "LONG",
    short = d?.action === "SHORT";
  const directed = long || short;
  const rr = plan?.rr ?? d?.risk_reward_ratio;
  const entry = directed ? d.entry_price : null;
  const sizingEntry = plan?.sizingEntry ?? entry;
  const stop = plan?.stop ?? d?.stop_loss;
  const target = plan?.target ?? d?.take_profit;
  const stopDistance = sizingEntry && stop ? Math.abs(sizingEntry - stop) : null;
  const stopLimit = c && sizingEntry ? Math.min(maxStopPercent * sizingEntry, 2 * c.atr) : null;
  const action = d?.action ?? status;
  const checks: [string, string, boolean | "wait" | undefined][] = [
    ["Weekday UTC", event.candleClose.slice(0, 16).replace("T", " "), isWeekdayUtc(Date.parse(event.candleClose))],
    [
      "4h EMA trend",
      c?.trend ?? "—",
      c && (directed ? c.trend === (long ? "Bullish" : "Bearish") : c.trend === "Neutral" ? false : "wait"),
    ],
    ["1h close · Donchian 20", money(c?.close), c && (directed ? (long ? c.close > c.high : c.close < c.low) : "wait")],
    ["Support / resistance", money(c?.low) + " / " + money(c?.high), undefined],
    [
      "EMA 9 / 21",
      money(c?.ema9) + " / " + money(c?.ema21),
      c && (directed ? (long ? c.ema9 > c.ema21 : c.ema9 < c.ema21) : "wait"),
    ],
    [
      "RSI / MACD histogram",
      money(c?.rsi) + " / " + signed(c?.histogram),
      c &&
        (directed
          ? long
            ? c.rsi > 50 && c.rsi < 75 && c.histogram > 0
            : c.rsi > 25 && c.rsi < 50 && c.histogram < 0
          : "wait"),
    ],
    ["Volume / SMA 20", money(c?.volumeRatio) + "×", c?.volumeRatio == null ? undefined : c.volumeRatio > 1],
    ["ADX 14 ≥ " + minAdxTrend + " and rising", money(c?.adx), c && c.adx >= minAdxTrend && c.rising],
    [
      "Volatility · 1.5× ATR",
      money(c && c.atr * 1.5),
      c && sizingEntry ? 1.5 * c.atr <= sizingEntry * maxStopPercent : undefined,
    ],
    ["Spread · open interest", money(c && c.ask - c.bid) + " · " + money(c?.openInterest), undefined],
    ["Funding", signed(c && c.funding * 100, "%"), undefined],
    ["No prior position", c ? (c.hadPosition ? "Position active" : "Flat") : "—", c && !c.hadPosition],
    [
      "Gemini confidence",
      d ? d.confidence + "%" : "—",
      d && c && directed ? d.confidence >= c.minConfidence : undefined,
    ],
    ["Reward / risk", rr ? money(rr) + "×" : "—", rr ? rr >= minRewardRisk : undefined],
    ["Proposed entry", money(entry), undefined],
    ["Risk sizing entry", money(plan?.sizingEntry), undefined],
    ["Stop loss / take profit", money(stop) + " / " + money(target), undefined],
    [
      "Stop distance / cap",
      money(stopDistance) + " / " + money(stopLimit),
      stopDistance != null && stopLimit != null ? stopDistance <= stopLimit : undefined,
    ],
    ["Target distance", money(sizingEntry && target ? Math.abs(sizingEntry - target) : null), undefined],
    ["Planned size · reserve", (plan?.qty ?? "—") + " · " + money(plan?.margin), undefined],
    ["Estimated loss at stop", money(plan?.risk), undefined],
    ["Available margin now", money(available), undefined],
  ];
  const projection = directed ? createTradeSetup(d) : null;
  const summary = [
    symbol,
    action,
    status,
    d?.reasoning,
    detail,
    ...checks.map(([k, v]) => k + "  " + v),
    projection && "Illustrative targets only · " + projection.targets.map((t) => t.level + " " + t.price).join(" · "),
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <VStack gap={3} className="inspection">
      <HStack justify="between" align="center" wrap="wrap" gap={2}>
        <strong>
          {symbol} · {action} · {status}
        </strong>
        <Button
          size="sm"
          label={copied || "Copy setup"}
          icon={<Copy size={13} />}
          onClick={() =>
            void navigator.clipboard
              .writeText(summary)
              .then(() => setCopied("Copied"))
              .catch(() => setCopied("Copy failed"))
          }
        />
      </HStack>
      {d && <p>{d.reasoning}</p>}
      {detail && detail !== d?.reasoning && <p className="trade-warning">{detail}</p>}
      <dl>
        {checks.map(([label, value, pass]) => (
          <HStack key={label} align="center" gap={2}>
            {pass == null ? (
              <Minus size={14} />
            ) : pass === "wait" ? (
              <Clock3 size={14} className="trade-warning" />
            ) : pass ? (
              <Check size={14} className="trade-positive" />
            ) : (
              <X size={14} className="trade-negative" />
            )}
            <dt>{label}</dt>
            <dd className="push">{value}</dd>
          </HStack>
        ))}
      </dl>
      <small>
        Recorded hourly inputs · USDT. A dash means unavailable or context only. Slippage can increase losses.
      </small>
      {projection && (
        <details>
          <summary>Illustrative targets · Score {projection.score.toFixed(1)} / 10</summary>
          <small>
            Simulation from the signal price. Score is Gemini confidence divided by ten. These targets do not place
            orders.
          </small>
          <HStack gap={3} wrap="wrap">
            {projection.targets.map((t) => (
              <small key={t.level}>
                {t.level} {money(t.price)}
              </small>
            ))}
          </HStack>
        </details>
      )}
      {trade && directed && <Button label="Review manual trade" variant="secondary" onClick={trade} />}
    </VStack>
  );
}
