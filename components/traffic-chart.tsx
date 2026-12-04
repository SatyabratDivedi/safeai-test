"use client";

import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ChartNoAxesColumn } from "lucide-react";
import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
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
  const lastIndex = buckets.length - 1;
  const [selected, setSelected] = useState(lastIndex);
  const [hovered, setHovered] = useState<number | null>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = hovered ?? selected;
  const active = buckets[activeIndex];
  const peak = Math.max(0, ...buckets.map(({ requests }) => requests));
  const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, peak / 4))));
  const step = Math.max(1, Math.ceil(peak / (4 * magnitude))) * magnitude;
  const ceiling = 4 * step;
  const labels = buckets.filter((_, index) => {
    return index === 0 || index === lastIndex || (lastIndex >= 10 && index === Math.round(lastIndex / 2));
  });

  function moveSelection(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destinations: Record<string, number> = {
      ArrowLeft: Math.max(0, index - 1),
      ArrowRight: Math.min(lastIndex, index + 1),
      Home: 0,
      End: lastIndex,
    };
    const target = destinations[event.key];
    if (typeof target !== "number") return;
    event.preventDefault();
    setHovered(null);
    buttons.current[target]?.focus();
  }

  return (
    <section className="traffic" aria-labelledby="traffic-heading">
      <Card padding={5} height="100%">
        <header className="chart-header">
          <VStack gap={0.5}>
            <Heading level={2} id="traffic-heading" className="section-title">Request volume</Heading>
            <Text as="p" type="supporting" color="secondary">
              {daysPerBucket === 1 ? "Requests per reporting day" : `Requests per group of up to ${daysPerBucket} reporting days`}
            </Text>
          </VStack>
          {active && (
            <VStack className="chart-readout" gap={0.5} align="end">
              <Text type="supporting" color="secondary">{formatRange(active.from, active.to)}</Text>
              <strong className="chart-count" key={active.from}>{numberFormat.format(active.requests)}</strong>
            </VStack>
          )}
        </header>

        {active ? (
          <figure className="chart">
            <HStack className="chart-plot">
              <VStack className="chart-grid" aria-hidden="true" justify="between">
                {[4, 3, 2, 1, 0].map((tick) => (
                  <HStack className="chart-tick" key={tick}>
                    <Text color="inherit">{compactFormat.format(tick * step)}</Text>
                  </HStack>
                ))}
              </VStack>
              <HStack
                className="chart-bars"
                role="group"
                aria-label="Request totals by date. Use the left and right arrow keys to change the date."
                onPointerLeave={() => setHovered(null)}
                style={{ "--bar-count": buckets.length, "--active-index": activeIndex } as CSSProperties}
              >
                {buckets.map(({ from, to, requests }, index) => (
                  <button
                    className="chart-column"
                    type="button"
                    key={from}
                    aria-label={`${formatRange(from, to)} · ${numberFormat.format(requests)} requests`}
                    aria-pressed={index === selected}
                    aria-current={index === activeIndex ? "true" : undefined}
                    tabIndex={index === selected ? 0 : -1}
                    ref={(button) => { buttons.current[index] = button; }}
                    onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(index); }}
                    onFocus={() => setSelected(index)}
                    onClick={() => setSelected(index)}
                    onKeyDown={(event) => moveSelection(event, index)}
                    style={{ "--bar-height": `${requests / ceiling * 100}%` } as CSSProperties}
                  />
                ))}
              </HStack>
            </HStack>
            <HStack className="chart-dates" aria-hidden="true" justify={labels.length > 1 ? "between" : "center"}>
              {labels.map(({ from, to }, index) => {
                const date = index === labels.length - 1 ? to : from;
                return <time key={from} dateTime={date}>{formatDay(date)}</time>;
              })}
            </HStack>
          </figure>
        ) : (
          <EmptyState isCompact title="No request data" description="Adjust your filters to see request volume." icon={<Icon icon={ChartNoAxesColumn} size="lg" />} />
        )}
      </Card>
    </section>
  );
}
