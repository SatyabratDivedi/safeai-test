export type UsageRecord = {
  date: string;
  service: string;
  region: string;
  requests: number;
  errors: number;
  p95_ms: number | null;
  cost_usd: number;
};

export type Filters = { service: string; from: string; to: string; q: string };

export class QueryError extends Error {}

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function readFilters(params: URLSearchParams): Filters {
  const service = (params.get("service") ?? "").trim().toLowerCase();
  const from = (params.get("from") ?? "").trim();
  const to = (params.get("to") ?? "").trim();
  const q = (params.get("q") ?? "").trim();

  if ((from && !isDate(from)) || (to && !isDate(to))) {
    throw new QueryError("Enter dates in YYYY-MM-DD format.");
  }
  if (from && to && from > to) {
    throw new QueryError("The start date must be on or before the end date.");
  }

  return { service, from, to, q };
}

export function readPositiveInteger(value: string | null, fallback: number, name: string) {
  if (value === null) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1) {
    throw new QueryError(`${name} must be a positive integer.`);
  }
  return number;
}

export function filterParams(filters: Filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  return params;
}

export function prepareUsage(source: readonly UsageRecord[]) {
  const rows: UsageRecord[] = [];
  const seen = new Set<string>();
  const locations = new Set<string>();
  const overlaps = new Set<string>();
  let missingLatency = 0;
  let negativeCosts = 0;

  for (const raw of source) {
    const row = { ...raw, service: raw.service.trim().toLowerCase(), region: raw.region.trim().toLowerCase() };
    const location = JSON.stringify([row.date, row.service, row.region]);
    const fingerprint = JSON.stringify([location, row.requests, row.errors, row.p95_ms, row.cost_usd]);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);

    if (locations.has(location)) overlaps.add(location);
    locations.add(location);
    if (row.p95_ms === null) missingLatency++;
    if (row.cost_usd < 0) negativeCosts++;
    rows.push(row);
  }

  rows.sort((a, b) => b.date.localeCompare(a.date) || a.service.localeCompare(b.service) || a.region.localeCompare(b.region));
  return {
    rows,
    services: [...new Set(rows.map((row) => row.service))].sort(),
    dateRange: { from: rows.at(-1)?.date ?? null, to: rows[0]?.date ?? null },
    quality: {
      sourceRows: source.length,
      duplicateRows: source.length - rows.length,
      overlappingKeys: overlaps.size,
      missingLatency,
      negativeCosts,
    },
  };
}

export function filterUsage(rows: readonly UsageRecord[], { service, from, to, q }: Filters) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    const searchable = `${row.service} ${row.region} ${row.date}`;
    return (
      (!service || row.service === service) &&
      (!from || row.date >= from) &&
      (!to || row.date <= to) &&
      terms.every((term) => searchable.includes(term))
    );
  });
}

function rate(errors: number, requests: number) {
  return requests > 0 ? (errors / requests) * 100 : null;
}

export function summarizeUsage(rows: readonly UsageRecord[]) {
  let requests = 0;
  let errors = 0;
  let costCents = 0;
  for (const row of rows) {
    requests += row.requests;
    errors += row.errors;
    costCents += Math.round(row.cost_usd * 100);
  }
  return { requests, errors, errorRate: rate(errors, requests), costUsd: costCents / 100 };
}

export function dailyRequests(rows: readonly UsageRecord[]) {
  const daily = new Map<string, number>();
  for (const row of rows) {
    daily.set(row.date, (daily.get(row.date) ?? 0) + row.requests);
  }
  return [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([date, requests]) => ({ date, requests }));
}

export type Insight =
  | {
      kind: "increase";
      service: string;
      earlierRate: number;
      recentRate: number;
      earlierFrom: string;
      earlierTo: string;
      recentFrom: string;
      recentTo: string;
    }
  | { kind: "highest"; service: string; errorRate: number; requests: number; errors: number }
  | null;

export function usageInsight(rows: readonly UsageRecord[]): Insight {
  const dates = [...new Set(rows.map((row) => row.date))].sort();
  const days = Math.min(7, Math.floor(dates.length / 2));
  const earlier = dates.slice(dates.length - days * 2, dates.length - days);
  const recent = dates.slice(dates.length - days);
  const earlierDates = new Set(earlier);
  const recentDates = new Set(recent);
  const services = new Map<string, UsageRecord[]>();
  for (const row of rows) {
    const serviceRows = services.get(row.service) ?? [];
    serviceRows.push(row);
    services.set(row.service, serviceRows);
  }

  let increase: Extract<Insight, { kind: "increase" }> | null = null;
  let highest: Extract<Insight, { kind: "highest" }> | null = null;
  for (const [service, serviceRows] of services) {
    const { requests, errors, errorRate } = summarizeUsage(serviceRows);
    if (errorRate !== null && (!highest || errorRate > highest.errorRate)) {
      highest = { kind: "highest", service, errorRate, requests, errors };
    }
    if (!days) continue;

    const earlierRows = serviceRows.filter((row) => earlierDates.has(row.date));
    const recentRows = serviceRows.filter((row) => recentDates.has(row.date));
    if (new Set(earlierRows.map((row) => row.date)).size < days || new Set(recentRows.map((row) => row.date)).size < days) continue;

    const earlierRate = summarizeUsage(earlierRows).errorRate;
    const recentRate = summarizeUsage(recentRows).errorRate;
    if (earlierRate === null || recentRate === null) continue;

    const change = recentRate - earlierRate;
    if (change >= 0.01 && (!increase || change > increase.recentRate - increase.earlierRate)) {
      increase = {
        kind: "increase",
        service,
        earlierRate,
        recentRate,
        earlierFrom: earlier[0],
        earlierTo: earlier[days - 1],
        recentFrom: recent[0],
        recentTo: recent[days - 1],
      };
    }
  }

  return increase ?? highest;
}

export function paginateUsage(rows: readonly UsageRecord[], requestedPage: number, pageSize: number) {
  const totalRecords = rows.length;
  const totalPages = Math.ceil(totalRecords / pageSize);
  const page = Math.min(requestedPage, Math.max(1, totalPages));
  const start = (page - 1) * pageSize;
  return {
    data: rows.slice(start, start + pageSize),
    pagination: { page, pageSize, totalRecords, totalPages },
  };
}
