import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";
import { VStack } from "@astryxdesign/core/VStack";
import { DashboardIcon } from "../components/dashboard-icon";
import { DashboardFilters } from "../components/dashboard-filters";
import { TrafficChart } from "../components/traffic-chart";
import { UsageInsight } from "../components/usage-insight";
import { UsageTable } from "../components/usage-table";
import { formatRange, numberFormat, percent, usdFormat } from "../lib/format";
import {
  dailyRequests,
  filterParams,
  filterUsage,
  paginateUsage,
  QueryError,
  readFilters,
  readPositiveInteger,
  summarizeUsage,
  usageInsight,
} from "../lib/usage";
import { usage } from "../lib/usage-data";

type SearchParams = Record<string, string | string[] | undefined>;

export default async function Dashboard({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
    else if (value?.[0] !== undefined) params.set(key, value[0]);
  }

  let filters = {
    service: params.get("service") ?? "",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    q: params.get("q") ?? "",
  };
  let page = 1;
  let filterError = "";
  try {
    filters = readFilters(params);
    page = readPositiveInteger(params.get("page"), 1, "page");
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    filterError = error.message;
  }

  const rows = filterError ? [] : filterUsage(usage.rows, filters);
  const summary = summarizeUsage(rows);
  const query = filterParams(filters).toString();
  const { from, to } = usage.dateRange;
  const serviceCount = new Set(rows.map(({ service }) => service)).size;
  const metrics = [
    {
      label: "Total requests",
      value: numberFormat.format(summary.requests),
      detail: `Across ${numberFormat.format(serviceCount)} ${serviceCount === 1 ? "service" : "services"}`,
      icon: "Layers3" as const,
      tone: "traffic-tone",
    },
    {
      label: "Error rate",
      value: summary.errorRate === null ? "—" : percent(summary.errorRate),
      detail: `${numberFormat.format(summary.errors)} errors recorded`,
      icon: "ShieldAlert" as const,
      tone: "warning-tone",
    },
    {
      label: "Net cost",
      value: usdFormat.format(summary.costUsd),
      detail: "Net spend in USD",
      icon: "Wallet" as const,
      tone: "cost-tone",
    },
  ];

  return (
    <AppShell
      height="auto"
      variant="wash"
      topNav={
        <TopNav
          label="ServiceLens navigation"
          heading={
            <TopNavHeading
              heading="ServiceLens"
              headingHref="/"
              logo={<HStack className="brand-mark" align="center" justify="center"><DashboardIcon name="Activity" size="md" /></HStack>}
            />
          }
          centerContent={
            <HStack className="section-nav" gap={2}>
              <TopNavItem label="Overview" href="#overview" />
              <TopNavItem label="Usage records" href="#records" />
            </HStack>
          }
          endContent={
            <Button
              label="View API"
              href={`/api/usage${query && !filterError ? `?${query}` : ""}`}
              variant="secondary"
              target="_blank"
              rel="noreferrer"
              icon={<DashboardIcon name="Code2" />}
            />
          }
        />
      }
    >
      <VStack className="dashboard" gap={5}>
        <header id="overview" className="page-heading">
          <VStack gap={1}>
            <Heading level={1} className="page-title">Service usage</Heading>
            <Text as="p" color="secondary">Monitor traffic, reliability, and spend across your services.</Text>
          </VStack>
          {from && to && (
            <HStack className="dataset-period" gap={3} align="center">
              <HStack className="icon-tile traffic-tone" align="center" justify="center"><DashboardIcon name="CalendarDays" /></HStack>
              <VStack gap={0.5}>
                <Text type="supporting" color="secondary">Dataset period</Text>
                <Text type="label" weight="semibold">{formatRange(from, to)}</Text>
              </VStack>
            </HStack>
          )}
        </header>

        <DashboardFilters filters={filters} services={usage.services} query={query} error={filterError} />

        <section className="metrics" aria-label="Key metrics">
          {metrics.map(({ label, value, detail, icon, tone }) => (
            <Card key={label} padding={5} height="100%">
              <VStack className="metric" gap={1.5}>
                <HStack align="center" gap={2}>
                  <HStack className={`icon-tile ${tone}`} align="center" justify="center"><DashboardIcon name={icon} /></HStack>
                  <Heading level={2} className="metric-label">{label}</Heading>
                </HStack>
                <p className="metric-value">{value}</p>
                <Text as="p" type="supporting" color="secondary">{detail}</Text>
              </VStack>
            </Card>
          ))}
        </section>

        <HStack className="overview" gap={4} align="stretch">
          <TrafficChart key={query} daily={dailyRequests(rows)} />
          <UsageInsight insight={usageInsight(rows)} filters={filters} />
        </HStack>

        <UsageTable {...paginateUsage(rows, page, 10)} filters={filters} quality={usage.quality} />
      </VStack>
    </AppShell>
  );
}
