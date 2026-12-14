import { memo } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { proportional, Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

const criteria = [
  {
    indicator: "EMA 9", purpose: "Short-term direction",
    check: "Does price move back above the fast average or break below it?",
  },
  {
    indicator: "EMA 21", purpose: "Trend confirmation",
    check: "Does price also reclaim or break below the slower average?",
  },
  {
    indicator: "EMA 200", purpose: "Broader trend",
    check: "Is price above or below the longer-term average?",
  },
  {
    indicator: "RSI 14", purpose: "Momentum strength",
    check: "LONG setups require 50 < RSI < 72. SHORT setups require 28 < RSI < 50.",
  },
  {
    indicator: "MACD", purpose: "Momentum direction",
    check: "Look for bullish momentum for a LONG and bearish momentum for a SHORT.",
  },
  {
    indicator: "ATR 14", purpose: "Volatility and stop distance",
    check: "The stop must be within both 2× ATR and 1.5% of the risk calculation price.",
  },
  {
    indicator: "Volume", purpose: "Market participation",
    check: "Did the latest closed candle trade more volume than average?",
  },
  {
    indicator: "Volume SMA 20", purpose: "Volume baseline",
    check: "Compare volume with the mean of the last 20 closed candles, including the latest.",
  },
  {
    indicator: "Open interest", purpose: "Futures positioning",
    check: "Gemini considers the size of outstanding futures positions alongside price action.",
  },
  {
    indicator: "Funding rate", purpose: "Cost of holding a position",
    check: "Gemini sees the current rate and the sum of rates settled over the past 24 hours.",
  },
  {
    indicator: "Liquidation heatmap", purpose: "Optional context",
    check: "MarginPad estimates where long and short liquidations are concentrated. Neither direction requires a price level to be reached or a heatmap to be available.",
  },
  {
    indicator: "Price action", purpose: "Support and resistance",
    check: "Look for support holding for a LONG or a rejection at resistance for a SHORT.",
  },
];

export const TradeCriteria = memo(function TradeCriteria() {
  return (
    <VStack as="section" id="trade-criteria" aria-labelledby="trade-criteria-heading" gap={3}>
      <Heading level={2} id="trade-criteria-heading" className="trade-section-title">
        Trade criteria
      </Heading>
      <section className="trade-table-panel compact-criteria" aria-label="Trading indicators and checks">
        {criteria.map(({ indicator, purpose, check }) => (
          <details key={indicator}>
            <summary>{indicator}</summary>
            <VStack gap={1}>
              <Text weight="semibold">{purpose}</Text>
              <Text color="secondary">{check}</Text>
            </VStack>
          </details>
        ))}
      </section>
      <section className="trade-table-panel trade-market-overview" aria-label="Trading indicators and checks">
        <Table data={criteria} idKey="indicator" density="compact" dividers="rows" hasHover columns={[
          { key: "indicator", header: "Indicator", width: proportional(1, { minWidth: 150 }) },
          { key: "purpose", header: "Purpose", width: proportional(1.3, { minWidth: 175 }) },
          { key: "check", header: "What we check", width: proportional(3, { minWidth: 280 }) },
        ]} />
      </section>
      <Text type="supporting" color="secondary">
        Gemini uses these inputs to suggest LONG, SHORT or HOLD. Before placing an order, TradePilot checks
        the configured confidence threshold, a minimum 1.5× reward relative to risk and available margin.
      </Text>
    </VStack>
  );
});
