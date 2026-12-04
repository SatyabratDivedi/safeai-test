import { usage } from "../../../lib/usage-data";
import {
  filterUsage,
  paginateUsage,
  QueryError,
  readFilters,
  readPositiveInteger,
  summarizeUsage,
  usageInsight,
} from "../../../lib/usage";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;

  try {
    const filters = readFilters(params);
    const page = readPositiveInteger(params.get("page"), 1, "page");
    const pageSize = readPositiveInteger(params.get("pageSize"), 50, "pageSize");
    if (pageSize > 200) throw new QueryError("pageSize must be at most 200.");

    const rows = filterUsage(usage.rows, filters);
    return Response.json({
      ...paginateUsage(rows, page, pageSize),
      filters,
      summary: summarizeUsage(rows),
      insight: usageInsight(rows),
      dataset: { services: usage.services, dateRange: usage.dateRange, quality: usage.quality },
    });
  } catch (error) {
    if (error instanceof QueryError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
