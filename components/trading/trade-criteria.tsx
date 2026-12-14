import { memo } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { proportional, Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

const criteria = [
  {
    indicator: "4H EMA 21 / 50", purpose: "Confirmed higher-timeframe trend",
    check: "LONG requires 4H EMA 21 above 4H EMA 50 and the last 6 closed 4H candles (24h) above 4H EMA 50; SHORT requires the inverse.",
  },
  {
    indicator: "Trading session", purpose: "Weekend whipsaw protection",
    check: "New entries only trigger Monday–Friday UTC; Saturday and Sunday UTC closes default to HOLD.",
  },
  {
    indicator: "Donchian 20 (1H)", purpose: "Breakout trigger",
    check: "LONG requires 1H close above the prior 20-hour high; SHORT requires 1H close below the prior 20-hour low.",
  },
  {
    indicator: "EMA 9 / 21", purpose: "Short-term momentum alignment",
    check: "EMA 9 must be above EMA 21 for LONG setups and below EMA 21 for SHORT setups.",
  },
  {
    indicator: "ADX 14", purpose: "Expanding trend-strength filter",
    check: "Requires ADX 14 ≥ 22 and rising vs the prior hour to avoid sideways chop and fading moves.",
  },
  {
    indicator: "RSI 14", purpose: "Momentum strength",
    check: "LONG setups require 50 < RSI < 75. SHORT setups require 25 < RSI < 50.",
  },
  {
    indicator: "MACD", purpose: "Momentum direction",
    check: "Look for a positive histogram for a LONG and a negative histogram for a SHORT.",
  },
  {
    indicator: "ATR 14", purpose: "Volatility gate & position sizing",
    check: "Stops target 1.5× ATR. Entries are skipped if 1.5× ATR exceeds 2.2% of entry, and position size caps planned loss at 0.75% of equity.",
  },
  {
    indicator: "Volume & SMA 20", purpose: "Breakout participation",
    check: "Latest closed 1H candle volume must exceed the 20-bar Volume SMA.",
  },
  {
    indicator: "Open interest", purpose: "Futures positioning",
    check: "Gemini considers the size of outstanding futures positions alongside breakout price action.",
  },
  {
    indicator: "Funding rate", purpose: "Cost of holding a position",
    check: "Gemini sees the current rate and the sum of rates settled over the past 24 hours.",
  },
  {
    indicator: "Liquidation heatmap", purpose: "Optional context",
    check: "MarginPad estimates where long and short liquidations are concentrated. Neither direction requires a price level to be reached or a heatmap to be available.",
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
        Gemini uses these 1-hour and 4-hour inputs to suggest LONG, SHORT or HOLD. Before placing an order, TradePilot enforces
        weekday UTC hours, confirmed 4H trend, rising ADX, confidence threshold, volatility limits, a minimum 2.0× reward-to-risk, and 0.75% fixed account risk sizing.
      </Text>
    </VStack>
  );
});
