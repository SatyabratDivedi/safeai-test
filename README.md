# ServiceLens

ServiceLens is a Next.js App Router dashboard for daily service traffic, reliability, latency, and spend. The dashboard and its API use the same filtering and aggregation code.

## Run locally

With Node.js 22.13 or later and npm installed, run:

```sh
npm ci && npm run dev
```

Open [the dashboard](http://localhost:3000) or [the JSON API](http://localhost:3000/api/usage). No environment variables or database are required. Run `npm test` for the data-handling tests, or `npm run build` to check the production build.

## Dashboard

- Filter by service and an inclusive date range. Search for terms in the service, region, or ISO date.
- Check total requests, request-weighted error rate, and net cost for the current selection. The request chart and insight reflect the same filters as the table.
- The reliability insight compares the latest two windows of up to seven reporting days each. A service must have records on each reporting day in both windows and requests in both windows. The dashboard highlights the largest increase of at least 0.01 percentage points. If none qualifies, it shows the selected service with the highest error rate.

## API

`GET /api/usage` returns `data`, `pagination`, `filters`, `summary`, `insight`, and `dataset` metadata. Each row contains the date, service, region, requests, errors, p95 latency in milliseconds, and cost in USD.

| Parameter | Behavior |
|---|---|
| `service` | Exact service name, case-insensitive |
| `from`, `to` | Inclusive ISO dates in `YYYY-MM-DD` format |
| `q` | Case-insensitive search. Each whitespace-separated term must match the service, region, or ISO date |
| `page` | Positive integer, default 1. Out-of-range pages return the last available page |
| `pageSize` | Positive integer, default 50, maximum 200 |

Rows are sorted by date descending, then service and region ascending. Summary and insight cover all matching rows. The API returns HTTP 400 for invalid dates or pagination values.

```sh
curl 'http://localhost:3000/api/usage?service=payments-api&from=2026-10-01&to=2026-10-15&q=ap-south-1'
```

## Data handling

The original assignment download is stored in [data/service-usage.json](data/service-usage.json). Replace that file with a new JSON array using the same schema and restart the development server or rebuild for production.

- Service and region names are trimmed and lowercased. Identical readings are counted once, which leaves 240 records from the 241 source rows.
- The two distinct `payments-api` readings on October 19 in `ap-south-1` are both included. The file does not establish which reading is authoritative.
- The table shows a dash for missing p95 latency. The API returns `null` for those readings.
- Negative costs are included in net spend. The app sums costs in cents. Error rate is total errors divided by total requests and is unavailable when total requests are zero.
