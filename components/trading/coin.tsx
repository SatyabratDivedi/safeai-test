import { useId } from "react";
import { Bitcoin, CircleDollarSign } from "lucide-react";
import type { Candle } from "../../lib/trading/types";

export function Coin({ symbol }: { symbol: string }) {
  const gradient = useId();
  if (symbol === "BTCUSDT") return <Bitcoin aria-hidden className="coin bitcoin" strokeWidth={2.6} />;
  if (symbol !== "SOLUSDT" && symbol !== "ETHUSDT") return <CircleDollarSign className="coin" aria-hidden />;
  return (
    <svg className="coin" viewBox="0 0 36 36" aria-hidden>
      {symbol === "ETHUSDT" ? (
        <>
          <circle cx="18" cy="18" r="18" fill="var(--asset-eth)" />
          <path fill="currentColor" d="M18 4 10 18l8 4.6V4zm0 20-8-4.5L18 32z" />
          <path fill="currentColor" opacity=".65" d="m18 4 8 14-8 4.6V4zm0 20 8-4.5L18 32z" />
          <path fill="var(--coin-base)" opacity=".16" d="m10 18 8-3.5 8 3.5-8 4.6z" />
        </>
      ) : (
        <>
          <defs>
            <linearGradient id={gradient} x1="1" y1="0" x2="0" y2="1">
              <stop stopColor="var(--asset-sol)" />
              <stop offset="1" stopColor="var(--sol-violet)" />
            </linearGradient>
          </defs>
          <circle cx="18" cy="18" r="18" fill="var(--coin-base)" />
          <path fill={`url(#${gradient})`} d="M11 9h18l-4 4H7zm-4 7h18l4 4H11zm4 7h18l-4 4H7z" />
        </>
      )}
    </svg>
  );
}

export function Sparkline({ candles, up }: { candles: Candle[]; up: boolean }) {
  if (!candles.length) return null;
  const values = candles.map((c) => c.close);
  const min = Math.min(...values);
  const range = Math.max(...values) - min || 1;
  const points = values.map((value, i) => `${i},${32 - ((value - min) / range) * 28}`).join(" ");
  return (
    <svg
      className={up ? "trade-positive" : "trade-negative"}
      viewBox={`0 0 ${values.length - 1} 36`}
      preserveAspectRatio="none"
      aria-hidden
    >
      <polyline points={points} stroke="currentColor" fill="none" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
