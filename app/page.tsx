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
  Activity as Pulse, ArrowDownRight, ArrowUpRight, Bitcoin, CircleAlert, Clock3, Layers3, Link2,
  LogIn, LogOut, Pause, Play, Radio, Settings2, ShieldCheck, Wallet,
} from "lucide-react";
import { Activity } from "../components/trading/activity";
import { MainnetConfirmation, SettingsModal, SignIn } from "../components/trading/controls";
import { localTime, money, signed } from "../components/trading/format";
import { MarketChart } from "../components/trading/market-chart";
import { LiveMarketOverview } from "../components/trading/market-overview";
import { TradeCriteria } from "../components/trading/trade-criteria";
import { defaults, nextCandleClose, symbols } from "../lib/trading/types";
import type { Asset, Dashboard, Symbol } from "../lib/trading/types";

const assets = {
  BTCUSDT: { name: "Bitcoin", short: "BTC", icon: Bitcoin },
  ETHUSDT: { name: "Ethereum", short: "ETH", icon: Layers3 },
  SOLUSDT: { name: "Solana", short: "SOL", icon: Pulse },
};

function AssetCard({ symbol, asset }: { symbol: Symbol; asset?: Asset }) {
  const { name, short, icon: Icon } = assets[symbol];
  const ticker = asset?.ticker;
  const change = ticker?.change24h;
  const up = (change ?? 0) >= 0;
  const positions = asset?.positions;
  return (
    <Card className="trade-asset-card" padding={4}>
      <VStack gap={3}>
        <HStack justify="between" align="center" gap={2}>
          <HStack gap={2} align="center">
            <HStack className={`trade-asset-icon trade-asset-${short.toLowerCase()}`} align="center" justify="center">
              <Icon size={18} aria-hidden />
            </HStack>
            <VStack gap={0}>
              <Heading level={3} className="trade-asset-symbol">{symbol}</Heading>
              <Text color="secondary" type="supporting">{name}</Text>
            </VStack>
          </HStack>
          {change != null && <HStack className={up ? "trade-positive trade-change" : "trade-negative trade-change"} align="center" gap={1}>
            {up ? <ArrowUpRight size={14} aria-hidden /> : <ArrowDownRight size={14} aria-hidden />}
            <Text className="tabular-nums">24h {signed(change * 100, "%")}</Text>
          </HStack>}
        </HStack>
        <HStack justify="between" align="end" gap={2} wrap="wrap">
          <p className="trade-price tabular-nums">{money(ticker?.last)} <small>USDT</small></p>
          <Text color="secondary" type="supporting">Mark {money(ticker?.mark)}</Text>
        </HStack>
        {positions?.length ? positions.map((position) => (
          <VStack key={position.side} className="trade-position" gap={2}>
            <HStack justify="between" align="center" gap={1}>
              <Text className={`trade-pill ${position.side === "Long" ? "trade-positive" : "trade-negative"}`}>{position.side}</Text>
              <Text className={`tabular-nums ${position.unrealizedPnl >= 0 ? "trade-positive" : "trade-negative"}`}>
                {signed(position.unrealizedPnl, " USDT")}
              </Text>
            </HStack>
            <HStack as="dl" gap={3} justify="between" className="trade-levels">
              <dt>TP</dt><dd>{money(position.takeProfit)}</dd>
              <dt>SL</dt><dd>{money(position.stopLoss)}</dd>
            </HStack>
          </VStack>
        )) : (
          <HStack className="trade-position" justify="between" align="center" gap={1}>
            <Text color="secondary" type="supporting">{positions ? "No open position" : "Position unavailable"}</Text>
            <Text color="secondary" type="supporting">PnL —</Text>
          </HStack>
        )}
      </VStack>
    </Card>
  );
}

export default function TradingDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [networkError, setNetworkError] = useState(false);
  const [modal, setModal] = useState<"signin" | "settings" | "mainnet" | null>(null);
  const refreshId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    try {
      const response = await fetch("/api/trading", { cache: "no-store", signal: AbortSignal.timeout(8_000) });
      const updated = await response.json() as Dashboard;
      if (id !== refreshId.current) return;
      setData(updated);
      setNetworkError(false);
    } catch {
      if (id === refreshId.current) setNetworkError(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const poll = window.setInterval(() => void refresh(), 5_000);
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
  const live = Boolean(heartbeat && now - heartbeat < 45_000);
  const snapshot = data?.snapshot;
  const stale = Boolean(snapshot && now - snapshot.updatedAt > 45_000);
  const marketData = stale || !snapshot ? [] : snapshot.assets;
  const seconds = now ? Math.ceil((nextCandleClose(now) - now) / 1000) : null;
  const countdown = seconds == null ? "—" :
    `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const banner = notice || (networkError ? "Dashboard connection interrupted." : data?.error) ||
    (stale ? "Market and account data are stale. Waiting for the worker." : "") ||
    snapshot?.issues[0] ||
    (data?.configured === false ? "Set DATABASE_URL, TRADING_ENCRYPTION_KEY, and TRADING_ADMIN_PASSWORD to connect the dashboard." : "");

  return (
    <AppShell height="auto" variant="wash" topNav={
      <TopNav label="TradePilot navigation" heading={
        <TopNavHeading heading="TradePilot" headingHref="#overview" logo={
          <HStack className="trade-brand" justify="center" align="center"><Pulse size={19} aria-hidden /></HStack>
        } />
      } centerContent={<HStack className="section-nav" gap={2}>
        <TopNavItem label="Overview" href="#overview" />
        <TopNavItem label="Markets" href="#markets" />
        <TopNavItem label="Activity" href="#activity" />
      </HStack>} endContent={
        <HStack gap={2} align="center">
          <Text className={`trade-venue trade-pill ${settings.environment === "mainnet" ? "trade-warning" : ""}`}>
            {settings.environment === "mainnet" ? "Mainnet" : "Testnet"}
          </Text>
          {data?.authenticated ? (
            <>
              <Button label="Trading settings" variant="ghost" icon={<Settings2 size={17} />} isIconOnly
                onClick={() => setModal("settings")} isDisabled={running || Boolean(data.error)} />
              <Button label="Sign out" variant="ghost" icon={<LogOut size={17} />} isIconOnly
                onClick={() => void run({ action: "logout" })} isDisabled={busy} />
            </>
          ) : <Button label="Sign in" size="sm" icon={<LogIn size={15} />} onClick={() => setModal("signin")} />}
        </HStack>
      } />
    }>
      <VStack className="trade-workspace" gap={5}>
        <header id="overview" className="trade-heading">
          <VStack gap={2}>
            <HStack gap={2} align="center" className="trade-kicker"><Radio size={14} aria-hidden />Bybit UTA</HStack>
            <Heading level={1} className="trade-title">Trading overview</Heading>
            <Text color="secondary">USDT perpetuals · 5-minute AI strategy</Text>
          </VStack>
          <Button label={running ? "Pause bot" : "Start bot"} variant={running ? "destructive" : "primary"}
            icon={running ? <Pause size={16} /> : <Play size={16} />} isLoading={busy}
            isDisabled={!data?.authenticated || (!running && (!connected || !live || Boolean(data.error)))}
            onClick={() => {
              if (!running && settings.environment === "mainnet") setModal("mainnet");
              else void run({ action: running ? "pause" : "start" });
            }} />
        </header>

        {banner && <HStack className="trade-notice" as="section" role="status" gap={2} align="center">
          <CircleAlert size={17} aria-hidden /><Text>{banner}</Text>
        </HStack>}

        <section className="trade-summary" aria-label="Bot and account status">
          <VStack gap={2}>
            <HStack gap={2} align="center" className="trade-summary-label"><Pulse size={16} aria-hidden /> Bot status</HStack>
            <p className="trade-summary-value">
              <i className={`trade-dot ${running && live ? "trade-dot-live" : ""}`} aria-hidden />
              {running ? live ? "Running" : "Worker offline" : "Paused"}
            </p>
            <Text type="supporting" color="secondary">{live ? "Worker connected" : "Waiting for worker"}</Text>
          </VStack>
          <VStack gap={2}>
            <HStack gap={2} align="center" className="trade-summary-label"><Clock3 size={16} aria-hidden /> Next 5m close</HStack>
            <p className="trade-summary-value tabular-nums">{countdown}</p>
            <Text type="supporting" color="secondary">{now ? `${localTime(nextCandleClose(now))} local time · +3s settlement` : "5-minute interval"}</Text>
          </VStack>
          <VStack gap={2}>
            <HStack gap={2} align="center" className="trade-summary-label"><Wallet size={16} aria-hidden /> USDT equity</HStack>
            <p className="trade-summary-value tabular-nums">{money(stale ? null : snapshot?.balance?.equity)}</p>
            <Text type="supporting" color="secondary">{snapshot?.balance?.available != null && !stale
              ? `${money(snapshot.balance.available)} USDT available` : connected ? "Waiting for wallet data" : "Bybit account disconnected"}</Text>
          </VStack>
        </section>

        <VStack as="section" id="markets" gap={3} aria-labelledby="markets-heading">
          <HStack align="end" justify="between" wrap="wrap" gap={2}>
            <Heading id="markets-heading" level={2} className="trade-section-title">Markets</Heading>
            <Text color="secondary" type="supporting">{snapshot && !stale
              ? `Updated ${localTime(snapshot.updatedAt, true)}` : "BTC, ETH, and SOL"}</Text>
          </HStack>
          <section className="trade-assets" aria-label="Tracked perpetual markets">
            {symbols.map((symbol) => <AssetCard key={symbol} symbol={symbol} asset={marketData.find((asset) => asset.symbol === symbol)} />)}
          </section>
        </VStack>

        <LiveMarketOverview />
        <TradeCriteria />

        <section className="trade-overview" aria-label="Market chart and strategy">
          <MarketChart assets={marketData} />
          <Card padding={5} className="trade-strategy">
            <VStack gap={4}>
              <HStack gap={2} justify="between" align="center">
                <Heading level={2} className="trade-section-title">Strategy settings</Heading>
                <ShieldCheck size={19} aria-hidden />
              </HStack>
              <dl className="trade-settings-list">
                <dt>Entry order</dt><dd>{settings.orderType === "Limit" ? "Limit · IOC" : "Market"}</dd>
                <dt>Isolated leverage</dt><dd>{settings.leverage}×</dd>
                <dt>Wallet risk per trade</dt><dd>{settings.riskPercent}%</dd>
                <dt>Minimum AI confidence</dt><dd>{settings.minConfidence}%</dd>
                <dt>Minimum reward-to-risk</dt><dd>1.5 : 1</dd>
              </dl>
              <HStack gap={2} align="center" className="trade-exchange">
                <Link2 size={15} aria-hidden />
                <Text color="secondary" type="supporting">{connected ? "Bybit key saved" : "Bybit account disconnected"}</Text>
              </HStack>
              <Button label={!data?.authenticated ? "Sign in to configure" : "Edit settings"} variant="secondary"
                isDisabled={running || Boolean(data?.error)} onClick={() => setModal(data?.authenticated ? "settings" : "signin")} />
            </VStack>
          </Card>
        </section>

        <Activity key={settings.environment} currentSignals={data?.currentSignals ?? []}
          decisions={data?.decisions ?? []} pnl={data?.pnl ?? []} running={running} />
      </VStack>
      {modal === "signin" && <SignIn command={command} close={() => setModal(null)} />}
      {modal === "settings" && data?.authenticated &&
        <SettingsModal settings={settings} connected={data.connected} command={command} close={() => setModal(null)} />}
      {modal === "mainnet" && <MainnetConfirmation command={command} close={() => setModal(null)} />}
    </AppShell>
  );
}
