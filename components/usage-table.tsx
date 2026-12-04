import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Popover } from "@astryxdesign/core/Popover";
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { DashboardIcon } from "./dashboard-icon";
import { formatDay, numberFormat, usdFormat } from "../lib/format";
import { filterParams, paginateUsage, type Filters, type prepareUsage } from "../lib/usage";

type UsageTableProps = ReturnType<typeof paginateUsage> & {
  filters: Filters;
  quality: ReturnType<typeof prepareUsage>["quality"];
};

const columns = ["Date", "Service", "Region", "Requests", "Errors", "p95 latency", "Cost (USD)"];

export function UsageTable({ data, pagination, filters, quality }: UsageTableProps) {
  const { page, pageSize, totalPages, totalRecords } = pagination;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, totalRecords);

  function pageHref(target: number) {
    const params = filterParams(filters);
    if (target > 1) params.set("page", String(target));
    return params.size ? `/?${params}` : "/";
  }

  return (
    <section id="records" className="records" aria-labelledby="records-heading">
      <Card padding={0}>
        <HStack as="header" className="records-header" padding={5} align="center" justify="between" gap={3}>
          <VStack gap={0.5}>
            <HStack gap={2} align="center">
              <Heading level={2} id="records-heading" className="section-title">Usage records</Heading>
              <Badge label={numberFormat.format(totalRecords)} variant="gray" />
            </HStack>
            <Text as="p" type="supporting" color="secondary">Daily metrics by service and region</Text>
          </VStack>
          <Popover
            label="Data notes"
            alignment="end"
            width="min(20rem, calc(100vw - 2rem))"
            padding={4}
            content={
              <VStack gap={2}>
                <Heading level={3}>Source data</Heading>
                <ul className="data-notes">
                  <li>{numberFormat.format(quality.sourceRows)} source rows.</li>
                  <li>Identical readings removed after normalizing capitalization ({quality.duplicateRows}).</li>
                  <li>Service, date, and region combinations with distinct readings ({quality.overlappingKeys}). Distinct readings are included.</li>
                  <li>Missing p95 values shown as a dash ({quality.missingLatency}).</li>
                  <li>Negative costs included in net spend ({quality.negativeCosts}).</li>
                </ul>
              </VStack>
            }
          >
            <Button label="Data notes" variant="secondary" size="sm" icon={<Icon icon="info" size="sm" />} />
          </Popover>
        </HStack>

        {data.length ? (
          <>
            <VStack className="table-scroll">
              <Table hasHover density="balanced" rowCount={totalRecords} rowIndexStart={first}>
                <TableHeader>
                  <TableRow>
                    {columns.map((column) => <TableHeaderCell key={column}>{column}</TableHeaderCell>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.map((row, index) => (
                    <TableRow key={first + index}>
                      <TableCell><time dateTime={row.date} title={row.date}>{formatDay(row.date)}</time></TableCell>
                      <TableCell><Text weight="semibold">{row.service}</Text></TableCell>
                      <TableCell><Text type="code">{row.region}</Text></TableCell>
                      <TableCell>{numberFormat.format(row.requests)}</TableCell>
                      <TableCell>{numberFormat.format(row.errors)}</TableCell>
                      <TableCell>
                        {row.p95_ms === null ? <abbr title="Unavailable">—</abbr> : `${numberFormat.format(row.p95_ms)} ms`}
                      </TableCell>
                      <TableCell>{usdFormat.format(row.cost_usd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </VStack>
            <HStack className="pagination" paddingBlock={3} paddingInline={5} justify="between" align="center" gap={3}>
              <Text type="label" color="secondary">Showing {numberFormat.format(first)}–{numberFormat.format(last)} of {numberFormat.format(totalRecords)} records</Text>
              {totalPages > 1 && (
                <HStack as="nav" aria-label="Usage records pages" align="center" gap={2}>
                  <Button label="Previous" size="sm" href={page > 1 ? pageHref(page - 1) : undefined} isDisabled={page === 1} />
                  <Text type="label" color="secondary">Page {page} of {totalPages}</Text>
                  <Button label="Next" size="sm" href={page < totalPages ? pageHref(page + 1) : undefined} isDisabled={page === totalPages} />
                </HStack>
              )}
            </HStack>
          </>
        ) : (
          <EmptyState
            title="No matching records"
            description="Change a filter or clear your selection to see more data."
            icon={<DashboardIcon name="ListFilter" size="lg" />}
            actions={<Button label="Clear filters" href="/" />}
          />
        )}
      </Card>
    </section>
  );
}
