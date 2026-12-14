import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { DashboardSnapshot } from "../../lib/trading/types";
import { localTime, money, signed } from "./format";

const prices = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 });
const sizes = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
const price = (value?: number | null) => value == null ? "—" : prices.format(value);

export function OpenPositions({ snapshot, live }: { snapshot: DashboardSnapshot; live: boolean }) {
  // The worker only computes available USDT for isolated accounts.
  const isolated = snapshot.balance?.available != null;
  const cards = snapshot.assets.flatMap(({ symbol, positions, ticker }) => positions?.map(position => {
    const { side, entry, size, leverage, unrealizedPnl: pnl, maintenanceMargin, initialMargin } = position;
    const amount = entry * size;
    const margin = leverage ? amount / leverage : null;
    const roi = margin ? pnl / margin * 100 : null;
    const collateral = (initialMargin ?? margin ?? 0) + pnl;
    const ratio = isolated && maintenanceMargin && (initialMargin || margin) && collateral > 0
      ? maintenanceMargin / collateral * 100 : null;
    const mark = position.markPrice ?? ticker?.mark;
    const fresh = live && mark != null;
    const metrics = [
      ["Amount (USDT)", money(amount)], ["Entry margin (USDT)", money(margin)],
      ["Est. margin ratio", ratio == null ? "—" : money(ratio) + "%"], ["Entry price", price(entry)],
      ["Mark price", price(mark)], ["Liq. price", price(position.liquidationPrice)],
      ["Breakeven price", price(position.breakEvenPrice)], [`Size (${symbol.slice(0, -4)})`, sizes.format(size)],
      ["Stop loss", position.stopLoss ? price(position.stopLoss) : "Not set"],
      ["Take profit", position.takeProfit ? price(position.takeProfit) : "Not set"],
    ];
    return (
      <Card key={symbol + side} className="position-card" padding={5}>
        <VStack gap={5}>
          <HStack align="center" gap={2} wrap="wrap">
            <Heading level={2} className="trade-section-title">{symbol}</Heading>
            <strong className={`trade-pill ${side === "Long" ? "trade-positive" : "trade-negative"}`}>{side}</strong>
            {isolated && <small className="trade-pill">Isolated</small>}
            {leverage && <small className="trade-pill">{leverage}×</small>}
            <small className={`position-status ${fresh ? "trade-positive" : "trade-warning"}`}>
              <i className={`trade-dot ${fresh ? "trade-dot-live" : ""}`} aria-hidden />
              {fresh ? "Live" : "Last snapshot"}
            </small>
          </HStack>
          <dl className={`position-returns ${pnl < 0 ? "trade-negative" : pnl > 0 ? "trade-positive" : ""}`}>
            <dt>Unrealized PnL (USDT)</dt><dd>{signed(pnl)}</dd>
            <dt>ROI</dt><dd>{signed(roi, "%")}</dd>
          </dl>
          <section className="position-details" aria-label="Position details">
            {metrics.map(([label, value]) => (
              <dl key={label}><dt>{label}</dt><dd className={value === "Not set" ? "trade-warning" : undefined}>{value}</dd></dl>
            ))}
          </section>
          <Text type="supporting" color="secondary">
            Bybit · {localTime(snapshot.updatedAt, true)} · Prices in USDT. ROI uses entry margin.
            {!position.stopLoss && " No stop loss is attached."}
          </Text>
        </VStack>
      </Card>
    );
  }) ?? []);
  return cards.length ? <section className="open-positions" aria-label="Open positions">{cards}</section> : null;
}
