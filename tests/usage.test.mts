import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  dailyRequests,
  filterUsage,
  paginateUsage,
  prepareUsage,
  QueryError,
  readFilters,
  readPositiveInteger,
  summarizeUsage,
  usageInsight,
  type UsageRecord,
} from "../lib/usage.ts";

const source: UsageRecord[] = JSON.parse(readFileSync(new URL("../data/service-usage.json", import.meta.url), "utf8"));
const { rows, services, quality } = prepareUsage(source);

test("keeps the source intact and handles its duplicate, mixed case, missing latency, and negative cost", () => {
  assert.deepEqual(quality, {
    sourceRows: 241,
    duplicateRows: 1,
    overlappingKeys: 1,
    missingLatency: 2,
    negativeCosts: 1,
  });
  assert.equal(rows.length, 240);
  assert.equal(services.length, 8);
  assert.ok(source.some((row) => row.service === "Payments-API"));
  assert.ok(services.includes("payments-api"));
  assert.ok(!services.includes("Payments-API"));
  assert.equal(rows.filter((row) => row.p95_ms === null).length, 2);
  assert.equal(rows.find((row) => row.cost_usd < 0)?.cost_usd, -130.28);
});

test("combines inclusive dates, normalized service, region search, and pagination", () => {
  const filters = readFilters(new URLSearchParams({
    service: "PAYMENTS-api",
    from: "2026-10-19",
    to: "2026-10-19",
    q: "AP-SOUTH",
  }));
  const matches = filterUsage(rows, filters);
  assert.equal(matches.length, 2);
  assert.ok(matches.every((row) => row.date === "2026-10-19" && row.service === "payments-api"));
  const page = paginateUsage(matches, 8, 1);
  assert.deepEqual(page.pagination, { page: 2, pageSize: 1, totalRecords: 2, totalPages: 2 });
  assert.equal(page.data.length, 1);
  assert.notEqual(page.data[0].requests, matches[0].requests);
  assert.equal(filterUsage(rows, { ...filters, q: "eu-west" }).length, 0);
});

test("adds signed cost and computes a request-weighted error rate with a zero-request guard", () => {
  const summary = summarizeUsage(rows);
  assert.deepEqual(summary, {
    requests: 44_817_354,
    errors: 168_255,
    costUsd: 16_730,
    errorRate: 168_255 / 44_817_354 * 100,
  });
  assert.deepEqual(summarizeUsage([]), { requests: 0, errors: 0, costUsd: 0, errorRate: null });
  const daily = dailyRequests(rows);
  assert.equal(daily.length, 30);
  assert.equal(daily.reduce((total, day) => total + day.requests, 0), summary.requests);
});

test("flags the largest comparable recent error-rate increase and handles a short selection", () => {
  const signal = usageInsight(rows);
  assert.equal(signal?.kind, "increase");
  assert.equal(signal.service, "search");
  assert.deepEqual(
    [signal.earlierFrom, signal.earlierTo, signal.recentFrom, signal.recentTo],
    ["2026-10-17", "2026-10-23", "2026-10-24", "2026-10-30"],
  );
  assert.equal(signal.earlierRate.toFixed(2), "0.84");
  assert.equal(signal.recentRate.toFixed(2), "2.70");
  assert.equal(usageInsight(rows.filter((row) => row.date === "2026-10-01"))?.kind, "highest");
  assert.equal(usageInsight([]), null);
});

test("rejects impossible, reversed dates and invalid page numbers", () => {
  assert.throws(() => readFilters(new URLSearchParams("from=2026-02-30")), QueryError);
  assert.throws(() => readFilters(new URLSearchParams("from=2026-10-30&to=2026-10-01")), QueryError);
  assert.throws(() => readPositiveInteger("0", 1, "page"), QueryError);
  assert.throws(() => readPositiveInteger("2.5", 1, "page"), QueryError);
  assert.equal(readPositiveInteger(null, 1, "page"), 1);
});
