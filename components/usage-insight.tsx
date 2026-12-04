import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { DashboardIcon } from "./dashboard-icon";
import { formatDay, numberFormat, percent } from "../lib/format";
import { filterParams, type Filters, type Insight } from "../lib/usage";

function windowLabel(from: string, to: string) {
  return from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`;
}

export function UsageInsight({ insight, filters }: { insight: Insight; filters: Filters }) {
  const rising = insight?.kind === "increase";

  return (
    <aside className="insight" aria-labelledby="insight-heading">
      <VStack gap={4} className="insight-content">
        <HStack gap={2} align="center">
          <HStack className={`icon-tile ${rising ? "warning-tone" : "traffic-tone"}`} align="center" justify="center">
            <DashboardIcon name={rising ? "TrendingUp" : "Activity"} />
          </HStack>
          <Heading level={2} id="insight-heading" className="section-title">Reliability insight</Heading>
        </HStack>

        {insight?.kind === "increase" && (
          <>
            <VStack gap={1}>
              <Heading level={3} className="insight-title">Error rate increased</Heading>
              <Text as="p" type="label" color="secondary">
                <strong>{insight.service}</strong> rose by <strong>{(insight.recentRate - insight.earlierRate).toFixed(2)} percentage points</strong> across the latest two reporting windows.
              </Text>
            </VStack>
            <dl className="insight-rates">
              <VStack gap={0.5}>
                <dt>{windowLabel(insight.earlierFrom, insight.earlierTo)}</dt>
                <dd>{percent(insight.earlierRate)}</dd>
              </VStack>
              <VStack gap={0.5}>
                <dt>{windowLabel(insight.recentFrom, insight.recentTo)}</dt>
                <dd className="increase-value">{percent(insight.recentRate)}</dd>
              </VStack>
            </dl>
          </>
        )}

        {insight?.kind === "highest" && (
          <>
            <VStack gap={1}>
              <Heading level={3} className="insight-title">Highest error rate</Heading>
              <Text as="p" type="label" color="secondary">
                <strong>{insight.service}</strong> recorded {numberFormat.format(insight.errors)} errors across {numberFormat.format(insight.requests)} requests.
              </Text>
            </VStack>
            <dl className="insight-rates">
              <VStack gap={0.5}>
                <dt>Error rate</dt>
                <dd>{percent(insight.errorRate)}</dd>
              </VStack>
            </dl>
          </>
        )}

        {!insight && (
          <VStack gap={1}>
            <Heading level={3} className="insight-title">No error rate available</Heading>
            <Text as="p" type="label" color="secondary">An error rate requires at least one request in the selected records.</Text>
          </VStack>
        )}

        {insight && filters.service !== insight.service && (
          <HStack className="insight-action">
            <Button
              label={`Inspect ${insight.service}`}
              variant="secondary"
              size="sm"
              href={`/?${filterParams({ ...filters, service: insight.service })}`}
            />
          </HStack>
        )}
      </VStack>
    </aside>
  );
}
