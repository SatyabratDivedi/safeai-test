export const numberFormat = new Intl.NumberFormat("en-US");
export const compactFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const percent = (value: number) => `${value.toFixed(2)}%`;

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function formatDay(day: string) {
  return shortDate.format(new Date(day));
}

export function formatRange(from: string, to: string) {
  return longDate.formatRange(new Date(from), new Date(to));
}
