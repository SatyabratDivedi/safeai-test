export const symbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT"] as const;
export const intervalMs = 300_000;
export const strategyIntervalMs = 3_600_000;
export const settlementMs = 3_000;
export const freshnessMs = 45_000;

export type Symbol = (typeof symbols)[number];
export type Environment = "testnet" | "mainnet";
export type OrderType = "Limit" | "Market";
export type Settings = {
  environment: Environment;
  leverage: number;
  riskPercent: number;
  minConfidence: number;
  orderType: OrderType;
};
export type Credentials = { key: string; secret: string };
export type KeyIpPermissions = { allowedIps: string[] | null };
export type Candle = { start: number; open: number; high: number; low: number; close: number; volume: number };
export type Ticker = {
  last: number; mark: number; bid: number; ask: number; change24h: number;
  fundingRate: number; fundingIntervalHours: number; openInterest: number;
};
export type Position = {
  openedAt?: number; side: "Long" | "Short"; size: number; entry: number; unrealizedPnl: number;
  leverage?: number | null; markPrice?: number | null; liquidationPrice?: number | null;
  breakEvenPrice?: number | null; initialMargin?: number | null; maintenanceMargin?: number | null;
  takeProfit: number | null; stopLoss: number | null;
};
export type Balance = { realized?: number | null; unrealized?: number | null; capturedAt?: number; equity: number; wallet: number; available: number | null };
export type Asset = { symbol: Symbol; ticker: Ticker | null; positions: Position[] | null; candles: Candle[] };
export type DashboardSnapshot = { assets: Asset[]; balance: Balance | null; updatedAt: number; issues: string[] };
export type Decision = {
  symbol: Symbol; action: "LONG" | "SHORT" | "HOLD"; confidence: number; entry_price: number;
  take_profit: number | null; stop_loss: number | null; risk_reward_ratio: number | null; reasoning: string;
};
export type Signal = {
  symbol: Symbol; candleClose: string; decision: Decision | null; status: string; detail: string | null;
};
export type Evaluation = Signal & {
  orderId?: string | null; average?: string | null; confirmedAt?: number; orderStatus: string | null; filledQuantity: string | null;
};
export type ClosedPnl = { symbol: Symbol; orderId: string; closedAt: string; quantity: number; pnl: number;
  details?: { side: "Long" | "Short" | null; entry: number | null; exit: number | null; fees: number | null; reason: string | null } | null;
};
export type Dashboard = {
  scope?: string; startedAt?: number | null; geminiConfigured?: boolean; events?: WorkerEvent[];
  authenticated: boolean; configured: boolean; error?: string;
  settings: Settings; running: boolean; connected: Record<Environment, boolean>;
  workerAt: number | null; snapshot: DashboardSnapshot | null; currentSignals: Signal[]; decisions: Evaluation[]; pnl: ClosedPnl[];
};

export const marginPercent = 10;
export const maxLossPercent = 25;
export const riskPercent = 0.75;
export const minRewardRisk = 2;
export const maxStopPercent = 0.022;
export const minAdxTrend = 22;
export const htfTrendPersistence = 6;
export const defaults: Settings = {
  environment: "testnet", leverage: 10, riskPercent, minConfidence: 75, orderType: "Limit",
};

export function isWeekdayUtc(timestampMs: number) {
  const day = new Date(timestampMs).getUTCDay();
  return day !== 0 && day !== 6;
}

export function nextCandleClose(now: number) {
  return Math.floor(now / intervalMs) * intervalMs + intervalMs;
}

export function nextStrategyClose(now: number) {
  return Math.floor(now / strategyIntervalMs) * strategyIntervalMs + strategyIntervalMs;
}

export type EquitySample = {
  at: number; equity: number; wallet: number; realized: number | null; unrealized: number | null;
};
export type AnalysisContext = {
  close: number; high: number; low: number; trend: string; volumeRatio: number | null;
  ema9: number; ema21: number; rsi: number; histogram: number; atr: number; adx: number; rising: boolean;
  openInterest: number; funding: number; bid: number; ask: number; hadPosition: boolean; minConfidence: number;
};
export type ExecutionPlan = {
  qty: string; sizingEntry?: number; margin: number; risk: number; rr: number; stop: number; target: number;
};
export type WorkerEvent = Signal & { at: number; id: string; context?: AnalysisContext; plan?: ExecutionPlan };
export type AccountOrder = {
  id: string; at: number; symbol: string; side: string; type: string; status: string;
  quantity: number; filled: number; price: number | null; average: number | null;
  trigger: string; reduceOnly: boolean;
};
export type LedgerEntry = {
  id: string; at: number; symbol: string; type: string; category: string; side: string;
  fee: number | null; funding: number | null; change: number; orderId: string;
  size: number | null; qty: number | null; price: number | null;
};
export type AccountRecords = {
  scope: string; start: number; end: number;
  transactions: LedgerEntry[] | null; orders: AccountOrder[] | null;
};
export type PerformanceHistory = {
  scope: string; samples: EquitySample[] | null; closed: ClosedPnl[]; synced: number | null;
  truncated: boolean;
};
