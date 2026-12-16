"use client";

import { useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { ArrowDown, ArrowUp, Pause, Play } from "lucide-react";
import { aggregate, type MarketStream, type Print } from "../../lib/trading/market-stream";
import { useFeed } from "./feeds";
import { digits, localTime, quote } from "./format";

type Props = { symbol: string; stream: MarketStream; tick: number };
const size = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 8, minimumFractionDigits: 3 });

export function LiveOrderBook({ symbol, stream, tick }: Props) {
  const { book, status, previousMid } = useFeed(stream);
  const [depth, setDepth] = useState(false);
  const [count, setCount] = useState(6);
  const [factor, setFactor] = useState(1);
  const decimals = digits(tick);
  const step = tick * factor;
  const asks = book ? aggregate(book.asks, step, true, count) : [];
  const bids = book ? aggregate(book.bids, step, false, count) : [];
  const max = Math.max(asks.at(-1)?.total ?? 0, bids.at(-1)?.total ?? 0);
  const ask = book ? Math.min(...book.asks.keys()) : 0;
  const bid = book ? Math.max(...book.bids.keys()) : 0;
  const mid = (ask + bid) / 2;
  const move = previousMid == null ? 0 : Math.sign(mid - previousMid);
  function rows(levels: typeof asks, sell: boolean) {
    return levels.map((r) => (
      <tr key={r.price} className={sell ? "ask" : "bid"}>
        <td>{quote(r.price, decimals)}</td>
        <td>{size(r.qty)}</td>
        <td>
          <i style={{ width: (r.total / max) * 100 + "%" }} />
          {size(r.total)}
        </td>
      </tr>
    ));
  }
  function line(levels: typeof asks, side: number) {
    return (
      "M200 170" +
      levels.map((r, i) => ` H${200 + (side * (i + 1) * 200) / levels.length} V${170 - (160 * r.total) / max}`).join("")
    );
  }
  return (
    <section className="panel order-book">
      <HStack align="center" gap={2} className="panel-heading">
        <button className="underline" aria-pressed={!depth} onClick={() => setDepth(false)}>
          Order Book
        </button>
        <button className="underline" aria-pressed={depth} onClick={() => setDepth(true)}>
          Depth
        </button>
        <small title={status} className={status === "Live" ? "trade-positive" : "trade-warning"}>
          <i className="led" />
          {status === "Live" ? "" : status}
        </small>
        <select
          className="push"
          aria-label="Price aggregation"
          value={factor}
          onChange={(e) => setFactor(+e.target.value)}
        >
          {[1, 5, 10, 50, 100].map((n) => (
            <option key={n} value={n}>
              {+(tick * n).toPrecision(10)}
            </option>
          ))}
        </select>
        <select aria-label="Levels per side" value={count} onChange={(e) => setCount(+e.target.value)}>
          {[6, 10, 20, 50].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </HStack>
      {!book ? (
        <p className="empty">Waiting for a fresh {symbol} snapshot…</p>
      ) : (
        <section className="flow-scroll">
          {depth ? (
            <figure className="depth">
              <svg
                viewBox="0 0 400 180"
                preserveAspectRatio="none"
                role="img"
                aria-label="Cumulative bids and asks by price level"
              >
                {[bids, asks].map((levels, i) => (
                  <g key={i} className={i ? "trade-negative" : "trade-positive"}>
                    <path d={line(levels, i ? 1 : -1) + " V170 Z"} fill="currentColor" fillOpacity=".17" />
                    <path d={line(levels, i ? 1 : -1)} stroke="currentColor" fill="none" strokeWidth="2" />
                  </g>
                ))}
              </svg>
              <HStack justify="between">
                <b className="trade-positive">{size(bids.at(-1)!.total)} bids</b>
                {quote(mid, decimals)} mid<b className="trade-negative">{size(asks.at(-1)!.total)} asks</b>
              </HStack>
              <HStack justify="between">
                {quote(bids.at(-1)!.price, decimals)}
                <small>Price levels · {symbol.slice(0, -4)}</small>
                {quote(asks.at(-1)!.price, decimals)}
              </HStack>
            </figure>
          ) : (
            <table className="flow">
              <thead>
                <tr>
                  <th>Price (USDT)</th>
                  <th>Qty ({symbol.slice(0, -4)})</th>
                  <th>Cumulative</th>
                </tr>
              </thead>
              <tbody>
                {rows(asks.reverse(), true)}
                <tr>
                  <td colSpan={3}>
                    <HStack align="center" className="mid" gap={1}>
                      <b className={move ? (move > 0 ? "trade-positive" : "trade-negative") : ""}>
                        {quote(mid, Math.max(2, 1 - Math.floor(Math.log10(tick))))}
                        {move !== 0 && (move > 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
                      </b>
                      <small>Mid</small>
                      <small className="push">Spread {quote(ask - bid, decimals)}</small>
                    </HStack>
                  </td>
                </tr>
                {rows(bids, false)}
              </tbody>
            </table>
          )}
        </section>
      )}
    </section>
  );
}

export function MarketTrades({ symbol, stream, tick }: Props) {
  const { prints, status } = useFeed(stream);
  const [paused, pause] = useState<Print[]>();
  const rows = paused ?? prints;
  const mean = rows.reduce((n, t) => n + +t.v, 0) / rows.length;
  return (
    <section className="panel market-trades">
      <HStack align="center" className="panel-heading" gap={2}>
        <h2>Market Trades</h2>
        <small className={status === "Live" && !paused ? "trade-positive" : "trade-warning"}>
          <i className="led" />
          {paused ? "Paused" : status === "Live" ? "Public" : status}
        </small>
        <button
          className="tool push"
          onClick={() => pause(paused ? undefined : prints)}
          aria-label={paused ? "Resume tape" : "Pause tape"}
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
      </HStack>
      <section className="flow-scroll" key={paused ? "paused" : "live"}>
        <table className="flow">
          <thead>
            <tr>
              <th>Price</th>
              <th title="Highlighted above three times the recent average">Qty ({symbol.slice(0, -4)})</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.i} className={t.S === "Buy" ? "bid" : "ask"}>
                <td>{quote(t.p, digits(tick))}</td>
                <td className={+t.v > mean * 3 ? "large" : ""}>{size(+t.v)}</td>
                <td>
                  {localTime(t.T, true)}.{String(t.T % 1000).padStart(3, "0")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="empty">Waiting for public trades…</p>}
      </section>
    </section>
  );
}
