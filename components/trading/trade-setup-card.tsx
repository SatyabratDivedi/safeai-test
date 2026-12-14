"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import {
  Check,
  CheckCircle2,
  Copy,
  Flag,
  Sparkles,
  Star,
  Target,
  XCircle,
  Zap,
} from "lucide-react";
import { createTradeSetup, formatPrice, type TradeSetup } from "../../lib/trading/setup";
import type { Candle, Decision, OrderType, Symbol } from "../../lib/trading/types";

export type TradeSetupCardProps = {
  decision: Decision | null | undefined;
  symbol: Symbol;
  orderType?: OrderType;
  candles?: Candle[];
  liquidationReference?: {
    peaks?: {
      long?: { price: number; intensity: number } | null;
      short?: { price: number; intensity: number } | null;
    };
  };
  onTakeTradeAction?: (symbol: Symbol) => Promise<void> | void;
  isTakingTrade?: boolean;
  isTaken?: boolean;
};

export function TradeSetupCard({
  decision,
  symbol,
  orderType = "Limit",
  candles,
  liquidationReference,
  onTakeTradeAction,
  isTakingTrade = false,
  isTaken = false,
}: TradeSetupCardProps) {
  const [copied, setCopied] = useState(false);

  const setup: TradeSetup | null = createTradeSetup(decision, {
    orderType,
    candles,
    liquidation_reference: liquidationReference,
  });

  if (!decision || decision.action === "HOLD" || !setup) {
    return (
      <Card padding={5} className="trade-setup-card">
        <VStack gap={3}>
          <HStack justify="between" align="center">
            <HStack gap={2} align="center">
              <Sparkles size={18} aria-hidden style={{ color: "var(--color-accent)" }} />
              <Heading level={3} className="trade-section-title">
                Trade Setup · {symbol}
              </Heading>
            </HStack>
            <Text className="trade-pill">Hold / No Trade</Text>
          </HStack>
          <Text color="secondary">
            {decision?.reasoning ||
              "Waiting for next 5-minute candle close. Trade setups trigger when momentum, trend structure, and volume align with required risk-reward."}
          </Text>
        </VStack>
      </Card>
    );
  }

  const isShort = setup.action === "SHORT";

  async function handleCopy() {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.rawText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard write failure
    }
  }

  return (
    <Card padding={5} className="trade-setup-card">
      <VStack gap={4}>
        {/* Header matching user image: 🔻 Bitcoin Short Trade Setup */}
        <HStack justify="between" align="center" wrap="wrap" gap={2}>
          <HStack gap={2} align="center">
            <Heading level={3} className="trade-section-title">
              {setup.title}
            </Heading>
            <Text
              className={`trade-pill ${isShort ? "trade-negative" : "trade-positive"}`}
            >
              {setup.action} · {setup.entryType === "limit order" ? "LIMIT" : "MARKET"}
            </Text>
          </HStack>
          <HStack gap={2}>
            <Button
              label={copied ? "Copied setup" : "Copy setup"}
              variant="secondary"
              size="sm"
              icon={copied ? <Check size={14} /> : <Copy size={14} />}
              onClick={() => void handleCopy()}
            />
            {onTakeTradeAction && (
              <Button
                label={isTaken ? "Order active" : "Take trade"}
                variant={isShort ? "destructive" : "primary"}
                size="sm"
                icon={<Zap size={14} />}
                isLoading={isTakingTrade}
                isDisabled={isTaken}
                onClick={() => void onTakeTradeAction(symbol)}
              />
            )}
          </HStack>
        </HStack>

        {/* Trade Score matching user image: ⭐ Trade score: 8.5 / 10, good to trade. */}
        <section className="trade-setup-item trade-setup-score" aria-label="Trade score">
          <HStack gap={2} align="center">
            <Star
              size={18}
              aria-hidden
              style={{ color: "var(--market-warning)", fill: "var(--market-warning)" }}
            />
            <Text weight="semibold">
              Trade score: {setup.score.toFixed(1)} / 10, {setup.scoreRating}
            </Text>
            <Text type="supporting" color="secondary" style={{ marginInlineStart: "auto" }}>
              Confidence {decision.confidence}% · R:R {setup.rewardRisk}:1
            </Text>
          </HStack>
        </section>

        {/* Entry & Stop Loss section matching image */}
        <VStack gap={2}>
          {/* 🎯 Entry */}
          <section className="trade-setup-item" aria-label="Entry level">
            <HStack gap={2} align="start">
              <Target
                size={18}
                aria-hidden
                style={{ color: "var(--color-accent)", marginTop: "0.15rem", flexShrink: 0 }}
              />
              <VStack gap={1}>
                <Text weight="semibold">
                  Entry: {formatPrice(setup.entry)} ({setup.entryType}), {setup.entryZone}
                </Text>
              </VStack>
            </HStack>
          </section>

          {/* ❌ Stop loss */}
          <section
            className="trade-setup-item"
            style={{
              borderColor: "color-mix(in srgb, var(--market-down) 30%, var(--color-border))",
            }}
            aria-label="Stop loss"
          >
            <HStack gap={2} align="start">
              <XCircle
                size={18}
                aria-hidden
                style={{ color: "var(--market-down)", marginTop: "0.15rem", flexShrink: 0 }}
              />
              <VStack gap={1}>
                <Text weight="semibold">
                  Stop loss: {formatPrice(setup.stopLoss)}.{" "}
                  <Text as="span" color="secondary" weight="normal">
                    {setup.stopLossReason}
                  </Text>
                </Text>
              </VStack>
            </HStack>
          </section>
        </VStack>

        {/* Take Profit targets: TP1, TP2, TP3, TP4 (Liquidity pool) */}
        <VStack gap={2} aria-label="Take profit targets">
          {setup.targets.map((target) => (
            <section
              key={target.level}
              className={`trade-setup-item ${
                target.isLiquidityPool
                  ? "trade-setup-item-liquidity"
                  : "trade-setup-item-target"
              }`}
            >
              <HStack gap={2} align="start">
                {target.isLiquidityPool ? (
                  <Flag
                    size={18}
                    aria-hidden
                    style={{
                      color: "var(--market-warning)",
                      marginTop: "0.15rem",
                      flexShrink: 0,
                    }}
                  />
                ) : (
                  <CheckCircle2
                    size={18}
                    aria-hidden
                    style={{
                      color: "var(--market-up)",
                      marginTop: "0.15rem",
                      flexShrink: 0,
                    }}
                  />
                )}
                <VStack gap={1}>
                  <HStack gap={2} align="center" wrap="wrap">
                    <Text weight="semibold">
                      {target.level}: {formatPrice(target.price)}
                    </Text>
                    {target.isLiquidityPool && (
                      <Text
                        className="trade-pill"
                        style={{
                          background:
                            "color-mix(in srgb, var(--market-warning) 15%, transparent)",
                          color: "var(--market-warning)",
                          borderColor:
                            "color-mix(in srgb, var(--market-warning) 30%, transparent)",
                        }}
                      >
                        Liquidity Pool
                      </Text>
                    )}
                  </HStack>
                  {target.description && (
                    <Text color="secondary" type="supporting">
                      {target.description}
                    </Text>
                  )}
                </VStack>
              </HStack>
            </section>
          ))}
        </VStack>
      </VStack>
    </Card>
  );
}
