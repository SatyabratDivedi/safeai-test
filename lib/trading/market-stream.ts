import { validBar } from "./public-feed.ts";
import { symbols, type Candle, type Environment } from "./types.ts";
import type { ChartInterval } from "./chart-intervals.ts";

type Levels = [string, string][];
type BookFrame = { s: string; b: Levels; a: Levels; u: number; seq: number; ts?: number };
type Depth = { price: number; qty: number; total: number };
export type Print = { s: string; i: string; T: number; S: "Buy" | "Sell"; p: string; v: string };
export type Quote = {
  lastPrice?: string;
  price24hPcnt?: string;
  markPrice?: string;
  fundingRate?: string;
  highPrice24h?: string;
  lowPrice24h?: string;
  volume24h?: string;
  openInterest?: string;
};
type Frame = { topic: string; type: string; ts: number; success?: boolean; data: unknown };
type Status = "Connecting" | "Live" | "Reconnecting" | "Stale" | "REST";

export class Book {
  bids = new Map<number, number>();
  asks = new Map<number, number>();
  update = 0;
  sequence = 0;

  apply(frame: BookFrame, snapshot: boolean) {
    if (!Number.isSafeInteger(frame.u) || !Number.isSafeInteger(frame.seq)) return false;
    if (snapshot) {
      this.bids.clear();
      this.asks.clear();
    } else {
      if (!this.update || frame.u === 1) return false;
      if (frame.u <= this.update) return true;
      if (frame.u !== this.update + 1 || frame.seq <= this.sequence) return false;
    }
    for (const [side, levels] of [
      [this.bids, frame.b],
      [this.asks, frame.a],
    ] as const) {
      for (const [p, v] of levels) {
        if (!(+p > 0) || !v || !Number.isFinite(+p) || !Number.isFinite(+v) || +v < 0) return false;
        if (+v === 0) side.delete(+p);
        else side.set(+p, +v);
      }
    }
    this.update = frame.u;
    this.sequence = frame.seq;
    return (
      !!this.bids.size &&
      !!this.asks.size &&
      this.bids.size <= 50 &&
      this.asks.size <= 50 &&
      Math.max(...this.bids.keys()) < Math.min(...this.asks.keys())
    );
  }
}

export function aggregate(levels: Map<number, number>, step: number, ask: boolean, count: number): Depth[] {
  const grouped = new Map<number, number>();
  for (const [price, qty] of levels) {
    const units = Number((price / step).toFixed(7));
    const bucket = Number(((ask ? Math.ceil(units) : Math.floor(units)) * step).toPrecision(13));
    grouped.set(bucket, (grouped.get(bucket) ?? 0) + qty);
  }
  let total = 0;
  return [...grouped]
    .sort(([a], [b]) => (ask ? a - b : b - a))
    .slice(0, count)
    .map(([price, qty]) => ({ price, qty, total: (total += qty) }));
}

export function mergePrints(symbol: string, old: Print[], rows: Print[]) {
  const seen = new Set<string>();
  return [...rows, ...old]
    .filter((t) => {
      if (
        t.s !== symbol ||
        !t.i ||
        seen.has(t.i) ||
        !Number.isFinite(t.T) ||
        !(+t.p > 0) ||
        !(+t.v > 0) ||
        !["Buy", "Sell"].includes(t.S)
      )
        return false;
      seen.add(t.i);
      return true;
    })
    .sort((a, b) => b.T - a.T)
    .slice(0, 100);
}

type Feed = {
  quotes: Record<string, Quote>;
  prints: Print[];
  book: Book | null;
  status: Status;
  candles: Candle[];
  failed: boolean;
  previousMid: number | null;
  lastBook: number;
};
const initial: Feed = {
  quotes: {},
  prints: [],
  book: null,
  status: "Connecting",
  candles: [],
  failed: false,
  previousMid: null,
  lastBook: 0,
};
export const retryMs = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt);

export function marketStream(environment: Environment, symbol: string, interval: ChartInterval) {
  let state = initial;
  let draft = state;
  const listeners = new Set<() => void>();
  const change = (patch: Partial<Feed>) => {
    draft = { ...draft, ...patch };
  };
  const flush = () => {
    if (draft === state) return;
    state = draft;
    listeners.forEach((listener) => listener());
  };
  function connect() {
    const url = "/api/market-feed?" + new URLSearchParams({ environment, symbol, interval: interval.label });
    const topic = "kline." + interval.bybit + "." + symbol;
    const controller = new AbortController();
    let socket: WebSocket | undefined;
    let book = new Book();
    let opened = 0;
    let attempt = 0,
      lastFrame = 0,
      lastKline = 0,
      lastPoll = 0,
      lastBarPoll = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let polling = false,
      loading = false;
    const stopped = () => controller.signal.aborted;
    const get = async (suffix: string) => {
      const r = await fetch(url + suffix, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]) });
      if (!r.ok) throw new Error("Feed unavailable");
      return r.json();
    };
    async function history() {
      if (loading) return;
      loading = true;
      lastBarPoll = Date.now();
      const previous = lastKline;
      try {
        const bars: Candle[] = await get("");
        if (stopped()) return;
        const latest = draft.candles.at(-1);
        if (latest && previous !== lastKline && latest.start >= bars.at(-1)!.start) {
          if (latest.start === bars.at(-1)!.start) bars.pop();
          if (bars.at(-1)?.start === latest.start - interval.ms) bars.push(latest);
        }
        change({ candles: bars, failed: false });
      } catch {
        if (!stopped()) change({ failed: true });
      } finally {
        loading = false;
      }
    }
    function publish(data: Book, at: number, status: Status) {
      const old = draft.book;
      const previousMid = old ? (Math.max(...old.bids.keys()) + Math.min(...old.asks.keys())) / 2 : null;
      change({ book: data, lastBook: at, previousMid, status });
    }
    async function snapshot() {
      if (polling || stopped()) return;
      polling = true;
      lastPoll = Date.now();
      try {
        const data = await get("&feed=snapshot");
        if (stopped()) return;
        if (data.trades) change({ prints: mergePrints(symbol, draft.prints, data.trades) });
        if (draft.status === "Live") return;
        if (data.ticker?.symbol === symbol) change({ quotes: { ...draft.quotes, [symbol]: data.ticker } });
        const backup = new Book();
        if (data.book?.s === symbol && backup.apply(data.book, true))
          publish(backup, data.book.ts, Date.now() - data.book.ts < 15_000 ? "REST" : "Stale");
      } catch {
        /* The reconnect loop owns recovery. */
      } finally {
        polling = false;
      }
    }
    function receive(frame: Frame) {
      if (frame.success === false) throw new Error("Subscription failed");
      const { type, data, ts } = frame;
      if (!frame.topic) return;
      if (frame.topic === "orderbook.50." + symbol) {
        const next = data as BookFrame;
        if (next.s !== symbol) return;
        if (!book.apply(next, type === "snapshot")) throw new Error("Resync");
        attempt = 0;
        // The exchange map is mutable. Clone only on the throttled publish tick.
        pendingBook = ts;
      } else if (frame.topic === "publicTrade." + symbol) {
        change({ prints: mergePrints(symbol, draft.prints, data as Print[]) });
      } else if (frame.topic.startsWith("tickers.")) {
        const pair = frame.topic.slice(8);
        const q = data as Quote & { symbol: string };
        if (q.symbol === pair && (pair === symbol || symbols.some((s) => s === pair))) {
          change({ quotes: { ...draft.quotes, [pair]: { ...(type === "snapshot" ? {} : draft.quotes[pair]), ...q } } });
        }
      } else if (frame.topic === topic) {
        const row = (data as Record<string, string>[])[0];
        const bar = {
          start: +row.start,
          open: +row.open,
          high: +row.high,
          low: +row.low,
          close: +row.close,
          volume: +row.volume,
        };
        const last = draft.candles.at(-1);
        if (!validBar(bar) || bar.start % interval.ms || ts < lastKline || (last && bar.start < last.start)) return;
        if (last && bar.start > last.start + interval.ms) {
          void history();
          return;
        }
        lastKline = ts;
        const bars = last?.start === bar.start ? draft.candles.slice(0, -1) : draft.candles.slice(-299);
        change({ candles: [...bars, bar], failed: false });
      }
    }
    let pendingBook = 0;
    function open() {
      if (stopped()) return;
      book = new Book();
      lastFrame = Date.now();
      const host = environment === "mainnet" ? "stream.bybit.com" : "stream-testnet.bybit.com";
      opened = lastFrame;
      const ws = (socket = new WebSocket("wss://" + host + "/v5/public/linear"));
      ws.onopen = () => {
        if (stopped() || socket !== ws) return;
        ws.send(
          JSON.stringify({
            op: "subscribe",
            args: [
              "orderbook.50." + symbol,
              "publicTrade." + symbol,
              topic,
              ...[...new Set([...symbols, symbol])].map((s) => "tickers." + s),
            ],
          }),
        );
        if (attempt) void history();
      };
      ws.onmessage = (message) => {
        if (stopped() || socket !== ws || ws.readyState !== 1) return;
        lastFrame = Date.now();
        try {
          receive(JSON.parse(message.data));
        } catch {
          pendingBook = 0;
          ws.close();
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (stopped() || socket !== ws) return;
        pendingBook = 0;
        change({ status: "Reconnecting", book: null, quotes: {} });
        retry = setTimeout(open, retryMs(attempt++));
      };
    }
    const ui = setInterval(() => {
      if (pendingBook) {
        const copy = Object.assign(new Book(), book, { bids: new Map(book.bids), asks: new Map(book.asks) });
        publish(copy, pendingBook, Date.now() - pendingBook > 15_000 ? "Stale" : "Live");
        pendingBook = 0;
      }
      flush();
    }, 160);
    const heartbeat = setInterval(() => {
      if (socket?.readyState === 1) socket.send(JSON.stringify({ op: "ping" }));
    }, 18_000);
    const watchdog = setInterval(() => {
      const now = Date.now();
      if (draft.status === "REST" && now - draft.lastBook > 15_000) change({ status: "Stale" });
      if (
        now - lastFrame > 32_000 ||
        (!book.update && now - opened > 18_000) ||
        ((draft.status === "Live" || draft.status === "Stale") && now - draft.lastBook > 15_000)
      ) {
        change({ status: "Stale" });
        socket?.close();
      }
      if (draft.status !== "Live" && now - lastPoll > 7000) void snapshot();
      if ((draft.candles.length < 2 || now - lastKline > 20_000) && now - lastBarPoll >= 12_000) void history();
    }, 2000);
    void history();
    void snapshot();
    open();
    return () => {
      controller.abort();
      clearTimeout(retry);
      clearInterval(ui);
      clearInterval(heartbeat);
      clearInterval(watchdog);
      socket?.close();
    };
  }
  return {
    connect,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => state,
    server: () => initial,
  };
}

export type MarketStream = ReturnType<typeof marketStream>;
