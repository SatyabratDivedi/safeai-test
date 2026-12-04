import { Activity, TrendingUp } from "lucide-react";
import Link from "next/link";
import { formatDay, numberFormat, percent } from "../lib/format";
import { filterParams, type Filters, type Insight } from "../lib/usage";

function windowLabel(from: string, to: string) {
  return from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`;
}

export function UsageInsight({ insight, filters }: { insight: Insight; filters: Filters }) {
  const rising = insight?.kind === "increase";

  return (
    <aside className="panel insight" aria-labelledby="insight-heading">
      <div className="insight-heading">
        <span className={`icon-tile ${rising ? "amber" : "mint"}`}>
          {rising ? <TrendingUp size={17} aria-hidden="true" /> : <Activity size={17} aria-hidden="true" />}
        </span>
        <h2 id="insight-heading">Reliability insight</h2>
      </div>

      {insight?.kind === "increase" && (
        <>
          <h3>Error rate increased</h3>
          <p className="insight-copy">
            <strong>{insight.service}</strong> rose by <strong>{(insight.recentRate - insight.earlierRate).toFixed(2)} percentage points</strong> across the latest two reporting windows.
          </p>
          <div className="insight-rates">
            <div>
              <span>{windowLabel(insight.earlierFrom, insight.earlierTo)}</span>
              <strong>{percent(insight.earlierRate)}</strong>
            </div>
            <div>
              <span>{windowLabel(insight.recentFrom, insight.recentTo)}</span>
              <strong className="increase-value">{percent(insight.recentRate)}</strong>
            </div>
          </div>
        </>
      )}

      {insight?.kind === "highest" && (
        <>
          <h3>Highest error rate</h3>
          <p className="insight-copy">
            <strong>{insight.service}</strong> recorded {numberFormat.format(insight.errors)} errors across {numberFormat.format(insight.requests)} requests in this selection.
          </p>
          <div className="insight-rates">
            <div><span>Error rate</span><strong>{percent(insight.errorRate)}</strong></div>
          </div>
        </>
      )}

      {!insight && (
        <>
          <h3>No error rate available</h3>
          <p className="insight-copy">An error rate requires at least one request in the selected records.</p>
        </>
      )}

      {insight && filters.service !== insight.service && (
        <Link className="inspect-link" href={`/?${filterParams({ ...filters, service: insight.service })}`} scroll={false}>
          Inspect {insight.service}
        </Link>
      )}
    </aside>
  );
}
