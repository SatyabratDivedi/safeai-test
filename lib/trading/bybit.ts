import { chartIntervals, type ChartInterval } from "./chart-intervals.ts";
import { createHmac } from "node:crypto";
import { closedCandles, historySize } from "./analysis.ts";
import { settlementMs, symbols } from "./types.ts";
import type { AccountOrder, LedgerEntry, Balance, ClosedPnl, Credentials, Environment, Position, Symbol, Ticker } from "./types.ts";

const hosts = { testnet: "https://api-testnet.bybit.com", mainnet: "https://api.bybit.com" };
const market = (symbol?: Symbol): Params => symbol ? { category: "linear", symbol } : { category: "linear" };
type Params = Record<string, string | number | boolean>;
type Listed<T> = { list: T[]; nextPageCursor?: string };

export type Instrument = { tickSize: string; qtyStep: string; minQty: number; maxQty: number;
  maxMarketQty: number; minNotional: number; minPrice: number; maxPrice: number; maxLeverage: number };
type PositionRow = { symbol: Symbol; positionIdx: number; side: string; size: string; avgPrice: string;
  leverage?: string; markPrice?: string; liqPrice?: string; breakEvenPrice?: string;
  positionIM?: string; positionMM?: string;
  unrealisedPnl: string; takeProfit: string; stopLoss: string; autoAddMargin: number };
type Order = { symbol: Symbol; orderId: string; orderLinkId: string; orderStatus: string;
  cumExecQty: string; avgPrice: string; reduceOnly: boolean; closeOnTrigger: boolean };
type TickerRow = { symbol: Symbol; lastPrice: string; markPrice: string; bid1Price: string; ask1Price: string;
  price24hPcnt: string; fundingRate: string; fundingIntervalHour: string; openInterest: string };
type WalletCoin = { cumRealisedPnl?: string; unrealisedPnl?: string; coin: string; equity: string; walletBalance: string; totalPositionIM: string;
  totalOrderIM: string; locked: string; bonus: string; spotBorrow?: string; borrowAmount?: string };

export const terminalOrders = new Set(["Filled", "Cancelled", "Rejected", "Deactivated", "PartiallyFilledCanceled"]);

export class BybitError extends Error {
  readonly code: number;

  constructor(path: string, code: number) {
    super(code === 10010
      ? "Bybit rejected the request because its source IP is outside the key’s allowlist. Add the public outbound IPs of the dashboard and worker in Bybit API Management."
      : `Bybit ${path} rejected the request (code ${code}).`);
    this.code = code;
  }
}

function number(value: unknown) {
  if ((typeof value !== "string" || !value.trim()) && typeof value !== "number") {
    throw new Error("Bybit returned a missing numeric field.");
  }
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error("Bybit returned an invalid number.");
  return n;
}

function price(value: unknown) {
  const n = number(value);
  if (n <= 0) throw new Error("Bybit returned a nonpositive price or instrument limit.");
  return n;
}

function optionalNumber(value?: string) {
  return value?.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
}

function optionalPrice(value?: string) {
  return value && Number(value) !== 0 ? price(value) : null;
}

function boundIps(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length === 1 && value[0] === "*") return [];
  if (!value.every((ip): ip is string => typeof ip === "string" && ip.trim() !== "" && !ip.includes("*"))) return null;
  return value;
}

function ticker(item: TickerRow): Ticker {
  const fundingRate = number(item.fundingRate);
  const fundingIntervalHours = price(item.fundingIntervalHour);
  return {
    last: price(item.lastPrice), mark: price(item.markPrice), bid: number(item.bid1Price || "0"), ask: number(item.ask1Price || "0"),
    change24h: number(item.price24hPcnt), fundingRate, fundingIntervalHours,
    openInterest: number(item.openInterest),
  };
}

export class Bybit {
  readonly environment: Environment;
  private readonly credentials?: Credentials;

  constructor(environment: Environment, credentials?: Credentials) {
    this.environment = environment;
    this.credentials = credentials;
  }

  private async request<T>(path: string, params: Params, signed = false, method: "GET" | "POST" = "GET") {
    const url = new URL(path, hosts[this.environment]);
    const payload = method === "POST" ? JSON.stringify(params) :
      new URLSearchParams(Object.entries(params).map(([name, value]) => [name, String(value)])).toString();
    if (method === "GET") url.search = payload;
    const headers: Record<string, string> = {};
    if (signed) {
      if (!this.credentials) throw new Error("Bybit credentials are missing.");
      const { key, secret } = this.credentials;
      const timestamp = String(Date.now());
      const window = "5000";
      const signature = createHmac("sha256", secret).update(timestamp + key + window + payload).digest("hex");
      Object.assign(headers, {
        "X-BAPI-API-KEY": key, "X-BAPI-TIMESTAMP": timestamp, "X-BAPI-RECV-WINDOW": window, "X-BAPI-SIGN": signature,
      });
    }
    if (method === "POST") headers["Content-Type"] = "application/json";
    const response = await fetch(url, { method, headers, body: method === "POST" ? payload : undefined,
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`Bybit ${path} returned HTTP ${response.status}.`);
    const body = await response.json();
    if (typeof body?.retCode !== "number") throw new Error(`Bybit ${path} returned an invalid response.`);
    if (body.retCode !== 0) throw new BybitError(path, body.retCode);
    if (!body.result || typeof body.result !== "object") {
      throw new Error(`Bybit ${path} returned an empty result.`);
    }
    return { result: body.result as T, time: body.time as number };
  }

  async validateKey() {
    const { result } = await this.request<{ readOnly: number; uta: number; permissions: Record<string, string[]>;
      userID: number; userIDInt64?: string; ips?: unknown }>("/v5/user/query-api", {}, true);
    const allowed = { ContractTrade: ["Order", "Position"], Derivatives: ["DerivativesTrade"] };
    const permissions = result.permissions;
    if (result.uta !== 1 || !permissions || ![0, 1].includes(result.readOnly) ||
      Object.entries(permissions).some(([scope, rights]) => !Array.isArray(rights) ||
        rights.some((right) => !(allowed[scope as keyof typeof allowed] ?? []).includes(right)))) {
      throw new Error("Use a Unified Trading key limited to derivatives. Disable all other permissions.");
    }
    const accountId = result.userIDInt64 && result.userIDInt64 !== "0"
      ? result.userIDInt64 : Number.isSafeInteger(result.userID) ? String(result.userID) : "";
    if (!/^[1-9]\d*$/.test(accountId)) throw new Error("Bybit returned an invalid account ID.");
    return {
      accountId,
      canTrade: result.readOnly === 0 && ["Order", "Position"].every((right) => permissions.ContractTrade?.includes(right)),
      allowedIps: boundIps(result.ips),
    };
  }

  async marginMode() {
    const { result } = await this.request<{ marginMode: string }>("/v5/account/info", {}, true);
    return result.marginMode;
  }

  async candles(symbol: Symbol, closeAt: number, count = historySize, interval: ChartInterval = chartIntervals[0]) {
    const { result, time } = await this.request<{ symbol: Symbol; list: string[][] }>("/v5/market/kline", {
      ...market(symbol), interval: interval.bybit, limit: count, end: closeAt - 1,
    });
    if (!Number.isFinite(time) || time < closeAt + settlementMs || result.symbol !== symbol || !Array.isArray(result.list)) {
      throw new Error("Waiting for Bybit to settle the requested candle.");
    }
    return closedCandles(result.list, closeAt, count > historySize ? count : Math.min(count, 200), interval.ms);
  }

  async tickers(symbol?: Symbol) {
    const { result } = await this.request<Listed<TickerRow>>("/v5/market/tickers", market(symbol));
    const entries = result.list.filter((item) => symbols.includes(item.symbol));
    return new Map(entries.map((item) => [item.symbol, ticker(item)]));
  }

  async funding24h(symbol: Symbol, end: number) {
    const start = end - 86_400_000;
    type Row = { symbol: Symbol; fundingRate: string; fundingRateTimestamp: string };
    const { result } = await this.request<Listed<Row>>("/v5/market/funding/history", {
      ...market(symbol), startTime: start + 1, endTime: end, limit: 200,
    });
    const rates = new Map<number, number>();
    for (const row of result.list) {
      const timestamp = number(row.fundingRateTimestamp);
      if (row.symbol === symbol && timestamp > start && timestamp <= end) rates.set(timestamp, number(row.fundingRate));
    }
    return { rate: rates.size ? [...rates.values()].reduce((sum, rate) => sum + rate, 0) : null, settlements: rates.size };
  }

  async openInterest(symbol: Symbol, now: number) {
    const { result } = await this.request<Listed<{ openInterest: string; timestamp: string }> & { symbol: Symbol }>(
      "/v5/market/open-interest", { ...market(symbol), intervalTime: "5min", limit: 3 });
    const latest = result.list.filter((row) => number(row.timestamp) <= now + 1_000)
      .sort((a, b) => number(b.timestamp) - number(a.timestamp))[0];
    if (result.symbol !== symbol || !latest || now - number(latest.timestamp) > 900_000) {
      throw new Error("Bybit open interest data is stale or missing.");
    }
    return { value: number(latest.openInterest), timestamp: number(latest.timestamp) };
  }

  async positions(symbol: Symbol) {
    const rows: PositionRow[] = [];
    const seenCursors = new Set<string>();
    let cursor = "";
    do {
      const { result: page } = await this.request<Listed<PositionRow>>("/v5/position/list",
        { ...market(symbol), ...(cursor ? { cursor } : {}) }, true);
      if (!Array.isArray(page.list)) throw new Error("Bybit returned an invalid position list.");
      if (page.list.some((row) => row?.symbol !== symbol)) {
        throw new Error(`Bybit returned a position for an unexpected market in the ${symbol} response.`);
      }
      rows.push(...page.list);

      cursor = page.nextPageCursor ?? "";
      if (typeof cursor !== "string") throw new Error("Bybit returned an invalid position cursor.");
      if (seenCursors.has(cursor)) throw new Error("Bybit position cursor did not advance.");
      seenCursors.add(cursor);
    } while (cursor);

    const positions: Position[] = rows.filter((row) => number(row.size) !== 0).map((row) => {
      if (row.side !== "Buy" && row.side !== "Sell") throw new Error("Bybit returned an unknown position side.");
      return { side: row.side === "Buy" ? "Long" : "Short", size: price(row.size), entry: price(row.avgPrice),
        unrealizedPnl: number(row.unrealisedPnl), takeProfit: optionalPrice(row.takeProfit),
        leverage: optionalPrice(row.leverage), markPrice: optionalPrice(row.markPrice),
        liquidationPrice: optionalPrice(row.liqPrice), breakEvenPrice: optionalPrice(row.breakEvenPrice),
        initialMargin: optionalPrice(row.positionIM), maintenanceMargin: optionalPrice(row.positionMM),
        stopLoss: optionalPrice(row.stopLoss) };
    });
    return { positions, oneWay: rows.length > 0 && rows.every((row) => row.positionIdx === 0),
      autoAddMargin: rows.some((row) => row.autoAddMargin === 1) };
  }

  async balance(isolated: boolean): Promise<Balance> {
    const { result, time } = await this.request<Listed<{ accountType: string; coin: WalletCoin[] }>>(
      "/v5/account/wallet-balance", { accountType: "UNIFIED", coin: "USDT" }, true);
    const account = result.list.find((item) => item.accountType === "UNIFIED");
    if (!account || !Array.isArray(account.coin)) throw new Error("Bybit Unified Trading wallet is unavailable.");
    const usdt = account.coin.find((coin) => coin.coin === "USDT");
    if (!usdt) return { equity: 0, wallet: 0, available: isolated ? 0 : null };
    const grossWallet = number(usdt.walletBalance);
    const wallet = grossWallet - number(usdt.spotBorrow ?? "0");
    return { equity: number(usdt.equity), wallet,
      capturedAt: Number.isFinite(time) ? time : undefined,
      realized: optionalNumber(usdt.cumRealisedPnl), unrealized: optionalNumber(usdt.unrealisedPnl),
      available: isolated ? Math.max(0, Math.min(wallet, number(usdt.equity)) -
        number(usdt.totalPositionIM) - number(usdt.totalOrderIM) - number(usdt.locked) - number(usdt.bonus) -
        number(usdt.borrowAmount ?? "0")) : null };
  }

  async instrument(symbol: Symbol): Promise<Instrument> {
    type Row = { symbol: Symbol; settleCoin: string; status: string; contractType: string;
      priceFilter: { tickSize: string; minPrice: string; maxPrice: string };
      leverageFilter: { maxLeverage: string }; lotSizeFilter: Record<string, string> };
    const { result } = await this.request<Listed<Row>>("/v5/market/instruments-info", market(symbol));
    const item = result.list.find((row) => row.symbol === symbol && row.settleCoin === "USDT" &&
      row.status === "Trading" && row.contractType === "LinearPerpetual");
    if (!item) throw new Error("Bybit instrument is not a tradable USDT perpetual.");
    const { priceFilter, lotSizeFilter, leverageFilter } = item;
    price(priceFilter.tickSize);
    price(lotSizeFilter.qtyStep);
    return { tickSize: priceFilter.tickSize, qtyStep: lotSizeFilter.qtyStep, minQty: price(lotSizeFilter.minOrderQty),
      maxQty: price(lotSizeFilter.maxOrderQty), maxMarketQty: price(lotSizeFilter.maxMktOrderQty),
      minNotional: price(lotSizeFilter.minNotionalValue), minPrice: price(priceFilter.minPrice),
      maxPrice: price(priceFilter.maxPrice), maxLeverage: price(leverageFilter.maxLeverage) };
  }

  async hasWorkingEntry(symbol: Symbol) {
    let cursor: string | undefined;
    do {
      const { result: page } = await this.request<Listed<Order>>("/v5/order/realtime",
        { ...market(symbol), openOnly: 0, limit: 50, ...(cursor ? { cursor } : {}) }, true);
      if (page.list.some((order) => order.reduceOnly !== true && order.closeOnTrigger !== true)) return true;
      if (page.nextPageCursor && page.nextPageCursor === cursor) throw new Error("Bybit open order cursor did not advance.");
      cursor = page.nextPageCursor;
    } while (cursor);
    return false;
  }

  async setLeverage(symbol: Symbol, leverage: number) {
    try {
      await this.request("/v5/position/set-leverage", {
        ...market(symbol), buyLeverage: String(leverage), sellLeverage: String(leverage),
      }, true, "POST");
    } catch (error) {
      if (!(error instanceof BybitError) || error.code !== 110043) throw error;
    }
  }

  async createOrder(symbol: Symbol, orderLinkId: string, order: Params) {
    const { result } = await this.request<{ orderId: string; orderLinkId: string }>("/v5/order/create", {
      ...order, ...market(symbol), orderLinkId, positionIdx: 0, tpslMode: "Full", tpTriggerBy: "MarkPrice",
      slTriggerBy: "MarkPrice", tpOrderType: "Market", slOrderType: "Market",
    }, true, "POST");
    if (!result.orderId || result.orderLinkId !== orderLinkId) throw new Error("Bybit order acknowledgement is incomplete.");
    return result.orderId;
  }

  async findOrder(symbol: Symbol, orderLinkId: string) {
    for (const path of ["/v5/order/realtime", "/v5/order/history"]) {
      const { result } = await this.request<Listed<Order>>(path, { ...market(symbol), orderLinkId }, true);
      const order = result.list.find((row) => row.symbol === symbol && row.orderLinkId === orderLinkId);
      if (order) {
        const quantity = number(order.cumExecQty);
        if (quantity < 0 || !order.orderId || !order.orderStatus || (order.orderStatus === "Filled" && quantity === 0)) {
          throw new Error("Bybit order status is incomplete.");
        }
        return { ...order, avgPrice: quantity > 0 ? String(price(order.avgPrice)) : null };
      }
    }
    return null;
  }

  // Read-only dashboard endpoints. Never pass a watchlist symbol to an execution method.
  async accountOrders(open: boolean, start: number, end: number): Promise<AccountOrder[]> {
    type Row = Order & { createdTime: string; side: string; price: string; qty: string; orderType: string; stopOrderType: string };
    const params: Params = open ? { openOnly: 0 } : { startTime: start, endTime: end };
    const rows = await this.pages<Row>(open ? "/v5/order/realtime" : "/v5/order/history",
      { category: "linear", settleCoin: "USDT", ...params });
    return rows.filter(row => row.orderId && row.symbol.endsWith("USDT")).map(row => ({
      id: row.orderId, symbol: row.symbol, at: number(row.createdTime), type: row.orderType, side: row.side,
      price: optionalPrice(row.price), average: optionalPrice(row.avgPrice), status: row.orderStatus,
      quantity: number(row.qty), filled: number(row.cumExecQty), reduceOnly: row.reduceOnly,
      trigger: row.stopOrderType || "",
    }));
  }

  async transactions(start: number, end: number): Promise<LedgerEntry[]> {
    const rows = await this.pages<Record<string, string>>("/v5/account/transaction-log",
      { accountType: "UNIFIED", currency: "USDT", startTime: start, endTime: end });
    const entries = new Map<string, LedgerEntry>();
    for (const row of rows) {
      if (!row.id || row.currency !== "USDT") throw new Error("Incomplete USDT transaction history.");
      entries.set(row.id, {
        id: row.id, at: number(row.transactionTime), symbol: row.symbol, type: row.type,
        category: row.category, side: row.side, orderId: row.orderId,
        change: number(row.change), fee: optionalNumber(row.fee), funding: optionalNumber(row.funding),
        size: optionalNumber(row.size), qty: optionalNumber(row.qty), price: optionalNumber(row.tradePrice),
      });
    }
    return [...entries.values()];
  }

  private async pages<T>(path: string, params: Params) {
    const results: T[] = [];
    const seen = new Set<string>();
    let cursor = "";
    do {
      const { result } = await this.request<Listed<T>>(path, { ...params, limit: 50, ...(cursor ? { cursor } : {}) }, true);
      results.push(...result.list);
      cursor = result.nextPageCursor ?? "";
      if (cursor && (seen.has(cursor) || seen.size >= 39)) throw new Error("Incomplete account history.");
      seen.add(cursor);
    } while (cursor);
    return results;
  }

  async *closedPnl(symbol: Symbol, start: number, end: number): AsyncGenerator<ClosedPnl> {
    type Row = { symbol: Symbol; orderId: string; updatedTime: string; closedSize: string; closedPnl: string;
      side?: string; avgEntryPrice?: string; avgExitPrice?: string; openFee?: string; closeFee?: string; execType?: string };
    let cursor: string | undefined;
    do {
      const { result: page } = await this.request<Listed<Row>>("/v5/position/closed-pnl", {
        ...market(symbol), startTime: start, endTime: end, limit: 100, ...(cursor ? { cursor } : {}),
      }, true);
      for (const row of page.list) {
        if (row.symbol === symbol && row.orderId) {
          const open = optionalNumber(row.openFee), close = optionalNumber(row.closeFee);
          yield { symbol, details: {
            side: row.side === "Buy" ? "Short" : row.side === "Sell" ? "Long" : null,
            entry: optionalNumber(row.avgEntryPrice), exit: optionalNumber(row.avgExitPrice),
            fees: open == null || close == null ? null : open + close,
            reason: row.execType && row.execType !== "Trade" ? row.execType : null,
          }, orderId: row.orderId, closedAt: new Date(number(row.updatedTime)).toISOString(),
            quantity: price(row.closedSize), pnl: number(row.closedPnl) };
        }
      }
      if (page.nextPageCursor && page.nextPageCursor === cursor) throw new Error("Bybit closed PnL cursor did not advance.");
      cursor = page.nextPageCursor;
    } while (cursor);
  }
}
