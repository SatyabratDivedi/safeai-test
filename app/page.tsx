import {
  Activity,
  CalendarDays,
  ChevronDown,
  Code2,
  DollarSign,
  Layers3,
  Search,
  ShieldAlert,
} from "lucide-react";
import Form from "next/form";
import Link from "next/link";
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
  const selectedUnknownService = filters.service && !usage.services.includes(filters.service);
  const metrics = [
    {
      label: "Total requests",
      value: numberFormat.format(summary.requests),
      detail: "Across the selected records",
      icon: Layers3,
      tone: "mint",
    },
    {
      label: "Error rate",
      value: summary.errorRate === null ? "—" : percent(summary.errorRate),
      detail: `${numberFormat.format(summary.errors)} errors recorded`,
      icon: ShieldAlert,
      tone: "amber",
    },
    {
      label: "Net cost",
      value: usdFormat.format(summary.costUsd),
      detail: "Total spend in USD",
      icon: DollarSign,
      tone: "violet",
    },
  ];

  return (
    <>
      <a href="#main" className="skip-link">Skip to dashboard</a>
      <header className="site-header">
        <div className="container topbar">
          <Link className="brand" href="/">
            <span className="brand-icon"><Activity size={21} strokeWidth={2.4} aria-hidden="true" /></span>
            <span>Service<span className="brand-accent">Lens</span></span>
          </Link>
          <a className="api-link" href={`/api/usage${query && !filterError ? `?${query}` : ""}`} target="_blank" rel="noreferrer">
            <Code2 size={17} aria-hidden="true" /> View API
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </header>

      <main id="main" className="container dashboard">
        <div className="page-heading">
          <div>
            <h1>Service usage</h1>
            <p>Monitor traffic, reliability, and spend across your services.</p>
          </div>
          {from && to && (
            <div className="dataset-period">
              <CalendarDays size={17} aria-hidden="true" />
              <span><small>Dataset period</small><strong>{formatRange(from, to)}</strong></span>
            </div>
          )}
        </div>

        <section className="filters" aria-label="Dashboard filters">
          <Form action="/" className="filter-form" key={query} scroll={false}>
            <label className="filter-field">
              <span>Service</span>
              <span className="select-wrap">
                <select name="service" defaultValue={filters.service}>
                  <option value="">All services</option>
                  {selectedUnknownService && <option value={filters.service}>{filters.service}</option>}
                  {usage.services.map((service) => <option key={service}>{service}</option>)}
                </select>
                <ChevronDown size={15} aria-hidden="true" />
              </span>
            </label>
            <label className="filter-field">
              <span>From</span>
              <input type="date" name="from" defaultValue={filters.from} />
            </label>
            <label className="filter-field">
              <span>To</span>
              <input type="date" name="to" defaultValue={filters.to} />
            </label>
            <label className="filter-field search-field">
              <span>Search</span>
              <span className="search-wrap">
                <Search size={16} aria-hidden="true" />
                <input type="search" name="q" placeholder="Service, region, or date" defaultValue={filters.q} />
              </span>
            </label>
            <div className="filter-actions">
              <button className="apply-button" type="submit">Apply filters</button>
              {query || filterError
                ? <Link className="reset-button" href="/" scroll={false}>Reset</Link>
                : <button className="reset-button" type="reset">Reset</button>}
            </div>
          </Form>
          {filterError && <p className="filter-error" role="alert">{filterError}</p>}
        </section>

        <section className="metrics" aria-label="Key metrics">
          {metrics.map(({ label, value, detail, icon: Icon, tone }) => (
            <div className="panel metric" key={label}>
              <div className="metric-heading">
                <h2>{label}</h2>
                <span className={`icon-tile ${tone}`}><Icon size={17} aria-hidden="true" /></span>
              </div>
              <p className="metric-value">{value}</p>
              <p className="metric-detail">{detail}</p>
            </div>
          ))}
        </section>

        <div className="overview">
          <TrafficChart daily={dailyRequests(rows)} />
          <UsageInsight insight={usageInsight(rows)} filters={filters} />
        </div>

        <UsageTable {...paginateUsage(rows, page, 10)} filters={filters} quality={usage.quality} />
      </main>
    </>
  );
}
