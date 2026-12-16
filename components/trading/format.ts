const numbers = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactEstimates = new Intl.NumberFormat("en-US", {
  notation: "compact", minimumFractionDigits: 2, maximumFractionDigits: 2, roundingMode: "trunc",
});

export function liquidationEstimate(value: number) {
  return value >= 1_000_000 ? compactEstimates.format(value) : money(value);
}

export function money(value: number | null | undefined) {
  return value == null ? "—" : numbers.format(value);
}

export function signed(value: number | null | undefined, suffix = "") {
  return value == null ? "—" : `${value > 0 ? "+" : ""}${money(value)}${suffix}`;
}

export function localTime(value: number | string, seconds = false) {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}), hour12: false });
}

export function localDateTime(value: string) {
  return new Date(value).toLocaleString([], {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });
}

export function quote(value?: number | string | null, decimals = 2) {
  if (value == null || value === "" || !Number.isFinite(+value)) return "—";
  return (+value).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
export function digits(tick: number) {
  return Math.min(12, Math.max(2, -Math.floor(Math.log10(tick))));
}
export const tone = (n?: number | null) => !n ? "" : n > 0 ? "trade-positive" : "trade-negative";
export function duration(ms: number) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(sec / 3600), Math.floor(sec / 60)%60, sec%60].map(n => String(n).padStart(2,"0")).join(":");
}
