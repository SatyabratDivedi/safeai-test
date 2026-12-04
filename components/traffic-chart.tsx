import type { CSSProperties } from "react";
import { BarChart3 } from "lucide-react";
import { compactFormat, formatDay, formatRange, numberFormat } from "../lib/format";

type DailyRequests = { date: string; requests: number };

function chartBuckets(daily: DailyRequests[]) {
  const daysPerBucket = Math.max(1, Math.ceil(daily.length / 30));
  const buckets = [];
  for (let start = 0; start < daily.length; start += daysPerBucket) {
    const days = daily.slice(start, start + daysPerBucket);
    buckets.push({
      from: days[0].date,
      to: days[days.length - 1].date,
      requests: days.reduce((total, day) => total + day.requests, 0),
    });
  }
  return { buckets, daysPerBucket };
}

export function TrafficChart({ daily }: { daily: DailyRequests[] }) {
  const { buckets, daysPerBucket } = chartBuckets(daily);
  const peak = Math.max(0, ...buckets.map((bucket) => bucket.requests));
  const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, peak / 4))));
  const step = Math.max(1, Math.ceil(peak / (4 * magnitude))) * magnitude;
  const ceiling = 4 * step;
  const labels = buckets.filter((_, index) => {
    const last = buckets.length - 1;
    return index === 0 || index === last || (last >= 10 && index === Math.round(last / 2));
  });

  return (
    <section className="panel traffic" aria-labelledby="traffic-heading">
      <div className="panel-header">
        <div>
          <h2 id="traffic-heading">Request volume</h2>
          <p>{daysPerBucket === 1 ? "Total requests per reporting day" : `Requests per group of up to ${daysPerBucket} reporting days`}</p>
        </div>
        <span className="legend"><span /> Requests</span>
      </div>

      {buckets.length > 0 ? (
        <div className="chart">
          <div className="chart-plot">
            <div className="chart-grid" aria-hidden="true">
              {[4, 3, 2, 1, 0].map((tick) => (
                <div key={tick}><span>{compactFormat.format(tick * step)}</span><i /></div>
              ))}
            </div>
            <div className="chart-bars" role="list" aria-label="Request totals by date">
              {buckets.map(({ from, to, requests }) => {
                const description = `${formatRange(from, to)} · ${numberFormat.format(requests)} requests`;
                return (
                  <div
                    className="chart-column"
                    key={from}
                    role="listitem"
                    aria-label={description}
                    title={description}
                  >
                    <span className="chart-bar" style={{ "--bar-height": `${requests / ceiling * 100}%` } as CSSProperties} />
                  </div>
                );
              })}
            </div>
          </div>
          <div className="chart-dates" aria-hidden="true">
            {labels.map(({ from }) => <time key={from} dateTime={from}>{formatDay(from)}</time>)}
          </div>
        </div>
      ) : (
        <div className="chart-empty"><BarChart3 size={22} aria-hidden="true" /> No request data for these filters.</div>
      )}
    </section>
  );
}
