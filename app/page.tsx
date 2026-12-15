"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";
import { VStack } from "@astryxdesign/core/VStack";
import {
  Activity as Pulse, Bot, ChartNoAxesCombined, CircleAlert, Clock3, LayoutGrid, Link2,
  LogIn, LogOut, Pause, Play, Settings2, ShieldCheck, Wallet,
} from "lucide-react";
import { Activity } from "../components/trading/activity";
import { MainnetConfirmation, SettingsModal, SignIn } from "../components/trading/controls";
import { localTime, money } from "../components/trading/format";
import { OpenPositions } from "../components/trading/positions";
import { MarketChart } from "../components/trading/market-chart";
import { Countdown, StatusArt } from "../components/trading/status-art";
import { LiveMarketOverview, useMarketOverview } from "../components/trading/market-overview";
import { TradeCriteria } from "../components/trading/trade-criteria";
import { defaults, freshnessMs, marginPercent, minRewardRisk, nextStrategyClose } from "../lib/trading/types";
import type { Dashboard } from "../lib/trading/types";

const navigation = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "markets", label: "Markets", icon: ChartNoAxesCombined },
  { id: "activity", label: "Activity", icon: Pulse },
  { id: "strategy", label: "Strategy", icon: ShieldCheck },
];

function Navigation() {
  const [active, setActive] = useState("overview");
  useEffect(() => {
    function update() {
      const visible = navigation.filter(({ id }) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= 140);
      setActive(visible.at(-1)?.id ?? "overview");
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return (
    <HStack className="section-nav" gap={2}>
      {navigation.map(({ id, label, icon: Icon }) => (
        <TopNavItem key={id} label={label} href={`#${id}`} isSelected={active === id} icon={<Icon size={16} />} />
      ))}
    </HStack>
  );
}

export default function TradingDashboard() {
  const overview = useMarketOverview();
  const [data, setData] = useState<Dashboard | null>(null);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [networkError, setNetworkError] = useState(false);
  const [modal, setModal] = useState<"signin" | "settings" | "mainnet" | null>(null);
  const refreshId = useRef(0);
  const refreshing = useRef(false);

  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    refreshing.current = true;
    try {
      const response = await fetch("/api/trading", { cache: "no-store", signal: AbortSignal.timeout(22_000) });
      const updated = await response.json() as Dashboard;
      if (id !== refreshId.current) return;
      setData(updated);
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
      if (!refreshing.current) void refresh();
    }, 5_000);
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1_000);
    return () => {
      ++refreshId.current;
      window.clearInterval(poll);
      window.clearInterval(timer);
    };
  }, [refresh]);

  async function command(body: object) {
    const response = await fetch("/api/trading", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error ?? "The dashboard could not complete this action.");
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
  const running = data?.running ?? false;
  const connected = Boolean(data?.connected[settings.environment]);
  const heartbeat = data?.workerAt;
  const live = Boolean(heartbeat && now - heartbeat < freshnessMs);
  const snapshot = data?.snapshot;
  const stale = Boolean(snapshot && now - snapshot.updatedAt >= freshnessMs);
  const marketData = stale ? undefined : snapshot?.assets;
  const seconds = now ? Math.ceil((nextStrategyClose(now) - now) / 1000) : null;
  const countdown = seconds == null ? "—" :
    `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const banner = notice || (networkError ? "Dashboard connection interrupted." : data?.error) ||
    (stale ? "Market and account data are stale. Retrying the dashboard refresh." : "") ||
    snapshot?.issues[0] ||
    (data?.configured === false ? "Set DATABASE_URL, TRADING_ENCRYPTION_KEY, and TRADING_ADMIN_PASSWORD to connect the dashboard." : "");

  return (
    <AppShell height="auto" variant="wash" topNav={
      <TopNav label="TradePilot navigation" heading={
        <TopNavHeading heading="TradePilot" headingHref="#overview" logo={
          <HStack className="trade-brand" justify="center" align="center"><svg viewBox="0 0 36 36" width="34" height="34" aria-hidden>
            <path fill="currentColor" d="M1 23 14 4h8L9 23zm9 9L29 4h7L17 32zm14 0 9-13v13z" />
          </svg></HStack>
        } />
      } centerContent={<Navigation />} endContent={
        <HStack gap={2} align="center">
          <Button label="View trade" href="/backtest" icon={<ChartNoAxesCombined size={16} />} />
          {data?.authenticated ? (
            <>
              <Text className={`trade-venue ${settings.environment === "mainnet" ? "trade-warning" : ""}`}>
                <i className="trade-dot" aria-hidden />{settings.environment === "mainnet" ? "Mainnet" : "Testnet"}
              </Text>
              <Button label="Trading settings" variant="ghost" icon={<Settings2 size={17} />} isIconOnly
                onClick={() => setModal("settings")} isDisabled={running || Boolean(data.error)} />
              <Button label="Sign out" variant="ghost" icon={<LogOut size={17} />} isIconOnly
                onClick={() => void run({ action: "logout" })} isDisabled={busy} />
            </>
          ) : <Button label="Sign in" size="md" icon={<LogIn size={15} />} onClick={() => setModal("signin")} />}
        </HStack>
      } />
    }>
      <VStack className="trade-workspace" gap={6}>
        <header id="overview" className="trade-heading">
          <VStack gap={2}>
            <Heading level={1} className="trade-title">Trading overview</Heading>
            <Text color="secondary" className="trade-subtitle">Bybit UTA · USDT perpetuals · 1h AI breakout strategy</Text>
          </VStack>
          <Button label={running ? "Pause bot" : "Start bot"} variant={running ? "destructive" : "primary"}
            icon={running ? <Pause size={16} /> : <Play size={16} />} isLoading={busy}
            isDisabled={!data || (data.authenticated && !running && (!connected || !live || Boolean(data.error)))}
            onClick={() => {
              if (!data?.authenticated) setModal("signin");
              else if (!running && settings.environment === "mainnet") setModal("mainnet");
              else void run({ action: running ? "pause" : "start" });
            }} />
        </header>

        {banner && <HStack className="trade-notice" as="section" role="status" gap={2} align="center">
          <CircleAlert size={17} aria-hidden /><Text>{banner}</Text>
        </HStack>}

        <section className="trade-summary" aria-label="Bot and account status">
          <VStack gap={2}>
            <HStack gap={2} align="center" className="trade-summary-label"><Bot size={18} aria-hidden /> Bot status</HStack>
            <p className="trade-summary-value">
              <i className={`trade-dot ${running && live ? "trade-dot-live" : ""}`} aria-hidden />
              {!data?.authenticated ? "Signed out" : running ? live ? "Running" : "Worker offline" : "Paused"}
            </p>
            <Text type="supporting" color="secondary">{!data?.authenticated ? "Sign in to monitor" : live ? "Worker connected" : "Worker offline · Automated trading unavailable"}</Text>
          </VStack>
          <VStack gap={2}>
            <HStack gap={2} align="center" className="trade-summary-label"><Clock3 size={16} aria-hidden /> Next candle close</HStack>
            <Countdown time={countdown} />
            <Text type="supporting" color="secondary">{now ? `${localTime(nextStrategyClose(now))} local · +3s settlement` : "1-hour interval"}</Text>
          </VStack>
          <VStack gap={2}>
            <HStack gap={2} align="center" className="trade-summary-label"><Wallet size={16} aria-hidden /> Account equity</HStack>
            <p className="trade-summary-value">{money(stale ? null : snapshot?.balance?.equity)} <small>USDT</small></p>
            <Text type="supporting" color="secondary">{snapshot?.balance?.available != null && !stale
              ? `${money(snapshot.balance.available)} USDT available` : !data?.authenticated ? "Sign in to view balance" : connected ? "Waiting for wallet data" : "No account connected"}</Text>
          </VStack>
          <StatusArt />
        </section>

        {data?.authenticated && snapshot &&
          <OpenPositions snapshot={snapshot} live={!stale && !networkError} />}

        <MarketChart
          signals={data?.currentSignals}
          assets={marketData}
          overview={overview}
          environment={settings.environment}
          onTakeTradeAction={data?.authenticated ? async (sym) => { await run({ action: "take-trade", symbol: sym }); } : undefined}
        />

        <Activity key={settings.environment} currentSignals={data?.currentSignals ?? []}
          decisions={data?.decisions ?? []} pnl={data?.pnl ?? []} running={running} />

        <section id="strategy" className="trade-overview" aria-label="Trading strategy">
          <LiveMarketOverview {...overview} />
          <Card padding={5} className="trade-strategy">
            <VStack gap={4}>
              <HStack gap={2} justify="between" align="center">
                <Heading level={2} className="trade-section-title">{data?.authenticated ? "Strategy settings" : "Strategy defaults"}</Heading>
                <ShieldCheck size={19} aria-hidden />
              </HStack>
              <dl className="trade-settings-list">
                <dt>Entry order</dt><dd>{settings.orderType === "Limit" ? "Limit · IOC" : "Market"}</dd>
                <dt>Isolated leverage</dt><dd>{settings.leverage}×</dd>
                <dt>Max margin per trade</dt><dd>{marginPercent}% of balance</dd>
                <dt>Risk per trade</dt><dd>{settings.riskPercent}% of equity</dd>
                <dt>Trading session</dt><dd>Mon–Fri UTC</dd>
                <dt>Minimum AI confidence</dt><dd>{settings.minConfidence}%</dd>
                <dt>Minimum reward-to-risk</dt><dd>{minRewardRisk} : 1</dd>
              </dl>
              <HStack gap={2} align="center" className="trade-exchange">
                <Link2 size={15} aria-hidden />
                <Text color="secondary" type="supporting">{connected ? "Bybit key saved" : "No account connected"}</Text>
              </HStack>
              <Button label={!data?.authenticated ? "Sign in to configure" : "Edit settings"} variant="secondary"
                isDisabled={running || Boolean(data?.error)} onClick={() => setModal(data?.authenticated ? "settings" : "signin")} />
            </VStack>
          </Card>
        </section>
        <TradeCriteria />
      </VStack>
      {modal === "signin" && <SignIn command={command} close={() => setModal(null)} />}
      {modal === "settings" && data?.authenticated &&
        <SettingsModal settings={settings} connected={data.connected} command={command} close={() => setModal(null)} />}
      {modal === "mainnet" && <MainnetConfirmation command={command} close={() => setModal(null)} />}
    </AppShell>
  );
}
