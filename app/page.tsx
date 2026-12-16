"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import {
  AlertOctagon,
  ChartNoAxesCombined,
  CircleAlert,
  LogIn,
  LogOut,
  Pause,
  Play,
  Settings2,
  Square,
} from "lucide-react";
import { Activity, Scanner } from "../components/trading/activity";
import { MainnetConfirmation, Modal, SettingsModal, SignIn } from "../components/trading/controls";
import { digits, duration, localDateTime, localTime, money } from "../components/trading/format";
import { PositionsTable } from "../components/trading/positions";
import { MarketChart, Watchlist } from "../components/trading/market-chart";
import { LiveMarketOverview, useMarketOverview } from "../components/trading/market-overview";
import { TradeCriteria } from "../components/trading/trade-criteria";
import { Portfolio } from "../components/trading/portfolio";
import { Notifications } from "../components/trading/notifications";
import { LiveOrderBook, MarketTrades } from "../components/trading/order-flow";
import { useResource } from "../components/trading/feeds";
import { marketStream } from "../lib/trading/market-stream";
import { activity } from "../lib/trading/events";
import { chartIntervals, type ChartInterval } from "../lib/trading/chart-intervals";
import {
  defaults,
  freshnessMs,
  marginPercent,
  minRewardRisk,
  nextStrategyClose,
  settlementMs,
} from "../lib/trading/types";
import type { AccountRecords, Dashboard, WorkerEvent } from "../lib/trading/types";

export default function TradingDashboard() {
  const overview = useMarketOverview();
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, changeInterval] = useState<ChartInterval>(chartIntervals[0]);
  const [mobile, setMobile] = useState("Book");
  const [review, setReview] = useState<WorkerEvent & { scope: string }>();
  const [stop, setStop] = useState(false);
  const [section, setSection] = useState("markets");
  const [data, setData] = useState<Dashboard | null>(null);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [networkError, setNetworkError] = useState(false);
  const [modal, setModal] = useState<"signin" | "settings" | "mainnet" | null>(null);
  const refreshId = useRef(0);
  const refreshing = useRef(false);
  const nextPoll = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    refreshing.current = true;
    try {
      const response = await fetch("/api/trading", { cache: "no-store", signal: AbortSignal.timeout(22_000) });
      const updated = (await response.json()) as Dashboard;
      if (id !== refreshId.current) return;
      if (!response.ok) throw new Error();
      setData(updated);
      nextPoll.current = Date.now() + (updated.authenticated ? 4000 : 55000);
      setNetworkError(false);
    } catch {
      if (id === refreshId.current) setNetworkError(true);
    } finally {
      if (id === refreshId.current) refreshing.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const poll = window.setInterval(() => {
      if (!refreshing.current && Date.now() >= nextPoll.current) void refresh();
    }, 5_000);
    const resume = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", resume);
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1_000);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      ++refreshId.current;
      window.clearInterval(poll);
      window.clearInterval(timer);
    };
  }, [refresh]);

  async function command(body: object) {
    const response = await fetch("/api/trading", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error ?? "The dashboard could not complete this action.");
    }
    if ("action" in body && body.action === "logout") {
      setData(null);
      setReview(undefined);
    }
    setNotice("");
    await refresh();
  }

  async function run(body: object) {
    setBusy(true);
    setNotice("");
    try {
      await command(body);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "The dashboard could not complete this action.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const settings = data?.settings ?? defaults;
  const auth = data?.authenticated;
  const connected = !!data?.connected[settings.environment];
  const running = !!data?.running;
  const live = !!(data?.workerAt && now && now - data.workerAt < freshnessMs);
  const stale = !!data?.snapshot && now - data.snapshot.updatedAt >= freshnessMs;
  const safe = useMemo(() => (data && stale ? { ...data, snapshot: null } : data), [data, stale]);
  const environment = auth ? settings.environment : "mainnet";
  const scope = data?.scope ?? "public";
  const stream = useMemo(() => marketStream(environment, symbol, interval), [environment, symbol, interval]);
  useEffect(() => stream.connect(), [stream]);
  const pairs =
    useResource<Record<string, number>>("/api/market-feed?feed=pairs&environment=" + environment)?.value ?? {};
  const tick = pairs[symbol] ?? (symbol === "BTCUSDT" ? 0.1 : 0.01);
  // Refresh the signed order ledger on a newly confirmed close to resolve TP/SL without faster polling.
  const closedAt = data?.pnl[0]?.closedAt;
  const records = useResource<AccountRecords>(
    connected && data?.scope
      ? "/api/trading?view=records&scope=" + scope + "&close=" + (closedAt ? Date.parse(closedAt) : 0)
      : undefined,
    60_000,
  );
  const events = useMemo(() => (data ? activity(data, records?.value) : []), [data, records]);
  const decision = events.find((e) => e.detail?.decision && e.detail.status === "Decided");
  const countdown = running && live ? duration(nextStrategyClose(now - settlementMs) + settlementMs - now) : "—";
  const banner =
    notice ||
    (networkError ? "Dashboard connection interrupted. Account data may be stale." : data?.error) ||
    (stale ? "Waiting for fresh account data." : data?.snapshot?.issues[0]) ||
    (data?.configured === false ? "Account services require local configuration. Public markets are available." : "");
  const signIn = () => setModal("signin");
  const select = (s: string) => {
    setSymbol(s);
    setSection("markets");
    document.getElementById("markets")?.scrollIntoView({ block: "start" });
  };
  const common = { data: safe, symbol, select, overview, now, live };
  const market = { ...common, stream, environment, pairs };
  const controlsDisabled = busy || !data || (!running && auth && (!connected || !live || !!data.error || networkError));
  const real = settings.environment === "mainnet";
  const start = () =>
    !auth
      ? signIn()
      : running
        ? void run({ action: "pause" })
        : real
          ? setModal("mainnet")
          : void run({ action: "start" });
  const nav = [
    ["markets", "Markets"],
    ["portfolio", "Portfolio"],
    ["bot", "Bot"],
    ["orders", "Orders"],
  ];
  return (
    <AppShell
      height="auto"
      variant="wash"
      topNav={
        <VStack className="terminal-head">
          <HStack className="terminal-nav" align="center" gap={3}>
            <a className="terminal-brand" href="#markets" onClick={() => setSection("markets")}>
              <svg viewBox="0 0 36 36" width="28" height="28" aria-hidden>
                <path fill="currentColor" d="M1 23 14 4h8L9 23zm9 9L29 4h7L17 32zm14 0 9-13v13z" />
              </svg>
              TradePilot
            </a>
            <nav aria-label="TradePilot">
              {nav.map(([id, name]) => (
                <a
                  key={id}
                  href={"#" + id}
                  onClick={() => setSection(id)}
                  aria-current={section === id ? "location" : undefined}
                >
                  {name}
                </a>
              ))}
              <a href="/backtest">Backtest</a>
            </nav>
            <HStack align="center" gap={1} className="push">
              {!auth && (
                <small className="readonly">
                  <i className="led" />
                  Read only
                </small>
              )}
              {auth && (
                <small className={real ? "real-money" : "paper"}>
                  {real ? "MAINNET · REAL MONEY" : "TESTNET · SIMULATED FUNDS"}
                </small>
              )}
              <a className="tool phone-backtest" href="/backtest" aria-label="Backtest">
                <ChartNoAxesCombined size={16} />
              </a>
              <Notifications
                key={scope}
                data={data}
                live={live}
                networkError={networkError}
                events={events}
                awaitingLedger={connected && !records}
              />
              <button
                className="tool"
                aria-label="Trading settings"
                title={running ? "Pause before changing settings" : "Trading settings"}
                disabled={running || !!data?.error}
                onClick={() => (auth ? setModal("settings") : signIn())}
              >
                <Settings2 size={18} />
              </button>
              {auth ? (
                <button
                  className="tool"
                  disabled={busy}
                  aria-label="Sign out"
                  onClick={() => void run({ action: "logout" })}
                >
                  <LogOut size={17} />
                </button>
              ) : (
                <Button label="Sign in" size="sm" variant="primary" icon={<LogIn size={14} />} onClick={signIn} />
              )}
            </HStack>
          </HStack>
          {auth && (
            <HStack gap={3} className="control-bar" align="center" wrap="wrap">
              <strong className={live && running ? "trade-positive" : "trade-warning"}>
                <i className="led" />
                {!live ? "Worker offline" : running ? "Running" : "Paused"}
              </strong>
              <small>Bybit {safe?.snapshot?.balance ? "connected" : connected ? "unavailable" : "not linked"}</small>
              <small>Gemini {data?.geminiConfigured ? "configured" : "unconfigured"}</small>
              <small>Heartbeat {data?.workerAt ? localTime(data.workerAt, true) : "—"}</small>
              <small>Last analysis {decision ? localDateTime(new Date(decision.at).toISOString()) : "—"}</small>
              <small>Next 1h scan {countdown}</small>
              <HStack gap={2} className="push" align="center">
                <Button
                  label={running ? "Pause bot" : "Start bot"}
                  size="sm"
                  variant="primary"
                  icon={running ? <Pause size={13} /> : <Play size={13} />}
                  isDisabled={!!controlsDisabled}
                  onClick={start}
                />
                <button className="tool" disabled={!running || busy} onClick={() => setStop(true)}>
                  <Square size={12} />
                  Stop bot
                </button>
                <button
                  className="tool emergency"
                  title="Immediately request a pause on automated entries. Positions stay open."
                  disabled={busy}
                  onClick={() => void run({ action: "pause" })}
                >
                  <AlertOctagon size={14} />
                  Emergency stop
                </button>
              </HStack>
              <small>
                All stops block new bot entries. Pending orders can fill. Close positions separately on Bybit.
              </small>
            </HStack>
          )}
        </VStack>
      }
    >
      <VStack className="terminal" gap={2} id="markets">
        {banner && (
          <HStack className="trade-notice" align="center" gap={2} role="alert">
            <CircleAlert size={15} />
            {banner}
          </HStack>
        )}
        <Watchlist {...market} />
        <MarketChart {...market} interval={interval} setInterval={changeInterval} decimals={digits(tick)} />
        <Portfolio key={"portfolio" + scope} data={safe} records={records?.value} now={now} signIn={signIn} />
        <Scanner {...common} stream={stream} countdown={countdown} review={(e) => setReview({ ...e, scope })} />
        <section className="market-panels" data-tab={mobile}>
          <HStack gap={2} className="mobile-tabs segments">
            {["Book", "Market trades", "Bot log"].map((t) => (
              <button key={t} aria-pressed={mobile === t} onClick={() => setMobile(t)}>
                {t}
              </button>
            ))}
          </HStack>
          <LiveOrderBook key={"book" + symbol + environment} stream={stream} symbol={symbol} tick={tick} />
          <MarketTrades key={"trades" + symbol + environment} stream={stream} symbol={symbol} tick={tick} />
          <Activity key={scope + symbol} {...common} events={events} signIn={signIn} />
        </section>
        <PositionsTable
          key={"ledger" + scope}
          data={safe}
          now={now}
          select={select}
          signIn={signIn}
          records={records?.value}
          failed={!!records?.failed}
        />
        <details id="strategy" className="panel strategy">
          <summary>Strategy · Hourly breakout and risk limits</summary>
          <VStack gap={4} padding={4}>
            <HStack gap={4} wrap="wrap" align="center">
              <strong>{auth ? "Strategy settings" : "Strategy defaults"}</strong>
              {settings.orderType === "Limit" ? "Limit · IOC" : "Market"} · {settings.leverage}× isolated ·{" "}
              {marginPercent}% margin cap · {settings.riskPercent}% risk · {minRewardRisk}× min reward / risk ·{" "}
              {settings.minConfidence}% min confidence · Weekdays UTC
              <Button
                label={auth ? "Trading settings" : "Sign in to configure"}
                size="sm"
                onClick={() => (auth ? setModal("settings") : signIn())}
                isDisabled={running}
              />
            </HStack>
            <TradeCriteria />
            <LiveMarketOverview {...overview} />
          </VStack>
        </details>
      </VStack>
      {modal === "signin" && <SignIn command={command} close={() => setModal(null)} />}
      {modal === "settings" && data?.authenticated && (
        <SettingsModal settings={settings} connected={data.connected} command={command} close={() => setModal(null)} />
      )}
      {modal === "mainnet" && auth && <MainnetConfirmation command={command} close={() => setModal(null)} />}
      {stop && (
        <Modal title="Stop automated entries?" busy={busy} close={() => setStop(false)}>
          <p>
            Stop uses the bot’s pause control until you start it again. Pending orders can fill. Open positions and
            their TP/SL orders stay on Bybit.
          </p>
          <Button
            label="Stop bot"
            variant="destructive"
            onClick={() => {
              setStop(false);
              void run({ action: "pause" });
            }}
          />
        </Modal>
      )}
      {review && review.scope === scope && auth && (
        <Modal title="Review manual trade" busy={busy} close={() => setReview(undefined)}>
          <strong className={real ? "trade-negative" : "trade-warning"}>
            {real ? "MAINNET · REAL MONEY" : "TESTNET · SIMULATED FUNDS"}
          </strong>
          <p>
            {review.symbol} · {review.decision?.action} · {settings.orderType} · {settings.leverage}×<br />
            Proposed entry {money(review.decision?.entry_price)} · TP {money(review.decision?.take_profit)} · SL{" "}
            {money(review.decision?.stop_loss)}
          </p>
          <p>This sends a manual order even if automation is paused. Bybit must still confirm any fill.</p>
          <Button
            label={real ? "Submit Mainnet order" : "Submit Testnet order"}
            variant="destructive"
            isDisabled={busy || stale || networkError}
            onClick={() => {
              setReview(undefined);
              void run({ action: "take-trade", symbol: review.symbol, candleClose: review.candleClose, scope });
            }}
          />
        </Modal>
      )}
    </AppShell>
  );
}
