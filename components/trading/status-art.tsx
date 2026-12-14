import { memo } from "react";

// Two families of contours sweep through the same ridge at different depths.
export const StatusArt = memo(function StatusArt() {
  return (
    <svg className="status-art" viewBox="0 0 520 150" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="ridge">
          <stop stopColor="var(--wave-deep)" stopOpacity="0" />
          <stop offset=".4" stopColor="var(--wave-line)" />
          <stop offset=".73" stopColor="var(--wave-peak)" />
          <stop offset="1" stopColor="var(--wave-deep)" />
        </linearGradient>
        <pattern id="stars" width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="7" cy="7" r=".8" fill="var(--color-accent)" opacity=".4" />
        </pattern>
      </defs>
      <rect width="520" height="150" fill="url(#stars)" />
      <g fill="none" stroke="url(#ridge)">
        {Array.from({ length: 46 }, (_, i) => (
          <path key={i} strokeWidth=".8" opacity={.85 - i * .014}
            d={`M0 145 Q80 ${120 - i * 2} 170 ${98 + i}
              C300 ${70 + i * 2} ${310 + i * 2} ${-55 + i * 3} 540 ${82 + i * 2}`} />
        ))}
        {Array.from({ length: 32 }, (_, i) => (
          <path key={i} strokeWidth=".75" opacity={.54 - i * .012}
            d={`M0 85 C180 ${-32 + i * 4} 230 ${240 - i * 2} 540 ${12 + i * 3}`} />
        ))}
      </g>
    </svg>
  );
});

export function Countdown({ time }: { time: string }) {
  return (
    <time className="trade-summary-value countdown" aria-label={time}>
      {Array.from(time, (digit, index) => <b aria-hidden key={index + digit}>{digit}</b>)}
    </time>
  );
}
