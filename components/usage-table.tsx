import { CircleHelp, ListFilter, Table2 } from "lucide-react";
import Link from "next/link";
import { formatDay, numberFormat, usdFormat } from "../lib/format";
import { filterParams, paginateUsage, type Filters, type prepareUsage } from "../lib/usage";

type UsageTableProps = ReturnType<typeof paginateUsage> & {
  filters: Filters;
  quality: ReturnType<typeof prepareUsage>["quality"];
};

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
    <section className="panel records" aria-labelledby="records-heading">
      <div className="panel-header records-header">
        <div className="records-title">
          <span className="icon-tile neutral"><Table2 size={17} aria-hidden="true" /></span>
          <div>
            <h2 id="records-heading">Usage records</h2>
            <p>Daily metrics by service and region</p>
          </div>
        </div>
        <details className="data-notes">
          <summary><CircleHelp size={15} aria-hidden="true" /> Data notes</summary>
          <div className="data-notes-panel">
            <h3>Source data</h3>
            <ul>
              <li>{numberFormat.format(quality.sourceRows)} source rows.</li>
              <li>Identical readings removed after normalizing capitalization ({quality.duplicateRows}).</li>
              <li>Service, date, and region combinations with distinct readings ({quality.overlappingKeys}). Both readings are included.</li>
              <li>Missing p95 values shown as a dash ({quality.missingLatency}).</li>
              <li>Negative cost rows included in net spend ({quality.negativeCosts}).</li>
            </ul>
          </div>
        </details>
      </div>

      {data.length ? (
        <>
          <div className="table-scroll" role="region" aria-label="Usage records table" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Service</th>
                  <th scope="col">Region</th>
                  <th scope="col" className="numeric">Requests</th>
                  <th scope="col" className="numeric">Errors</th>
                  <th scope="col" className="numeric">p95 latency</th>
                  <th scope="col" className="numeric">Cost (USD)</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row, index) => (
                  <tr key={first + index}>
                    <td><time dateTime={row.date} title={row.date}>{formatDay(row.date)}</time></td>
                    <td className="service-name">{row.service}</td>
                    <td><span className="region-label">{row.region}</span></td>
                    <td className="numeric">{numberFormat.format(row.requests)}</td>
                    <td className="numeric">{numberFormat.format(row.errors)}</td>
                    <td className="numeric">
                      {row.p95_ms === null ? <span aria-label="Unavailable" title="Unavailable">—</span> : `${numberFormat.format(row.p95_ms)} ms`}
                    </td>
                    <td className="numeric">{usdFormat.format(row.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <span>Showing {numberFormat.format(first)}–{numberFormat.format(last)} of {numberFormat.format(totalRecords)} records</span>
            {totalPages > 1 && (
              <nav aria-label="Usage records pages">
                {page > 1 ? <Link href={pageHref(page - 1)} scroll={false}>Previous</Link> : <span aria-disabled="true">Previous</span>}
                <span className="page-count">Page {page} of {totalPages}</span>
                {page < totalPages ? <Link href={pageHref(page + 1)} scroll={false}>Next</Link> : <span aria-disabled="true">Next</span>}
              </nav>
            )}
          </div>
        </>
      ) : (
        <div className="records-empty">
          <ListFilter size={22} aria-hidden="true" />
          <h3>No matching records</h3>
          <p>Change a filter or clear your selection to see more data.</p>
          <Link href="/" scroll={false}>Clear filters</Link>
        </div>
      )}
    </section>
  );
}
