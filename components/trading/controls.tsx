"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { X } from "lucide-react";
import type { Environment, KeyIpPermissions, OrderType, Settings } from "../../lib/trading/types";

function Modal({ title, children, close, busy }: { title: string; children: ReactNode; close: () => void; busy: boolean }) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);
  return (
    <dialog ref={element} className="trade-modal" aria-labelledby="trade-modal-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
      <VStack gap={4}>
        <HStack justify="between" align="center" gap={3}>
          <Heading id="trade-modal-title" level={2} className="trade-section-title">{title}</Heading>
          <Button label="Close dialog" icon={<X size={17} />} isIconOnly variant="ghost" isDisabled={busy} onClick={close} />
        </HStack>
        {children}
      </VStack>
    </dialog>
  );
}

type Command = (body: object) => Promise<void>;

function useSubmit(command: Command, close: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>, body: object) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await command(body);
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request could not be completed.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

export function SignIn({ command, close }: { command: Command; close: () => void }) {
  const [password, setPassword] = useState("");
  const { busy, error, submit } = useSubmit(command, close);
  return (
    <Modal title="Sign in to TradePilot" close={close} busy={busy}>
      <form onSubmit={(event) => void submit(event, { action: "login", password })}>
        <VStack gap={4}>
          <Text color="secondary">Sign in to view your balance, manage the bot and review trading activity.</Text>
          <TextInput label="Dashboard password" type="password" autoComplete="current-password"
            value={password} onChange={setPassword} hasAutoFocus />
          {error && <p className="trade-form-error" role="alert">{error}</p>}
          <HStack justify="end"><Button label="Sign in" type="submit" variant="primary" isLoading={busy} /></HStack>
        </VStack>
      </form>
    </Modal>
  );
}

export function MainnetConfirmation({ command, close }: { command: Command; close: () => void }) {
  const { busy, error, submit } = useSubmit(command, close);
  return (
    <Modal title="Start Mainnet trading?" close={close} busy={busy}>
      <form onSubmit={(event) => void submit(event, { action: "start", confirmEnvironment: "mainnet" })}>
        <VStack gap={4}>
          <Text>This enables automated orders on your connected Bybit Mainnet account.</Text>
          {error && <p className="trade-form-error" role="alert">{error}</p>}
          <HStack justify="end" gap={2}>
            <Button label="Cancel" variant="ghost" onClick={close} isDisabled={busy} />
            <Button label="Start Mainnet bot" type="submit" variant="primary" isLoading={busy} />
          </HStack>
        </VStack>
      </form>
    </Modal>
  );
}

async function permissionRequest<T>(body: object, fallback: string): Promise<T> {
  const response = await fetch("/api/trading", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  }).catch(() => { throw new Error(fallback); });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? fallback);
  return result;
}

function ApiKeyPermissions({ environment, connected }: { environment: Environment; connected: boolean }) {
  const [permissions, setPermissions] = useState<KeyIpPermissions>();
  const [error, setError] = useState("");
  const [dashboardIp, setDashboardIp] = useState("");
  const [dashboardIpError, setDashboardIpError] = useState("");
  const managementUrl = environment === "testnet"
    ? "https://testnet.bybit.com/app/user/api-management"
    : "https://www.bybit.com/app/user/api-management";

  async function check() {
    const fallback = "Could not check the key’s IP allowlist.";
    setError("");
    try {
      setPermissions(await permissionRequest<KeyIpPermissions>({ action: "key-ip-permissions", environment }, fallback));
    } catch (cause) {
      setPermissions(undefined);
      setError(cause instanceof Error ? cause.message : fallback);
    }
  }

  async function checkDashboardIp() {
    const fallback = "Could not detect the dashboard’s public IPv4.";
    setDashboardIpError("");
    try {
      const { ip } = await permissionRequest<{ ip: string }>({ action: "dashboard-outbound-ip" }, fallback);
      setDashboardIp(ip);
    } catch (cause) {
      setDashboardIp("");
      setDashboardIpError(cause instanceof Error ? cause.message : fallback);
    }
  }

  const ips = permissions?.allowedIps;
  let status = connected ? "Check the saved key’s IP allowlist." : "Save a key to check its IP allowlist.";
  if (ips === null) status = "Bybit did not report IP permissions for this key.";
  else if (ips?.length === 0) status = "Bybit reports no IP restriction for this key.";
  else if (ips?.length) status = `Allowed IP addresses: ${ips.join(", ")}`;

  return (
    <VStack as="section" gap={2} aria-labelledby="key-permissions-heading">
      <Text as="h3" id="key-permissions-heading" type="label" weight="semibold">API key permissions</Text>
      <Text as="p" type="supporting" color="secondary">
        Add the dashboard’s public outbound IP in Bybit before saving the key. If the worker runs elsewhere, add its outbound IP too.
      </Text>
      <HStack align="center" gap={2} wrap="wrap">
        <Link href={managementUrl} isExternalLink type="supporting">Manage IP addresses in Bybit</Link>
        <Button label="Check dashboard IP" variant="secondary" size="sm" clickAction={checkDashboardIp} />
        {connected && <Button label="Check IP allowlist" variant="secondary" size="sm" clickAction={check} />}
      </HStack>
      {dashboardIpError && <p className="trade-form-error" role="alert">{dashboardIpError}</p>}
      <VStack role="status">
        {dashboardIp && <Text as="p" type="supporting">Dashboard outbound IPv4 <Text type="code">{dashboardIp}</Text></Text>}
      </VStack>
      {error ? <p className="trade-form-error" role="alert">{error}</p> : (
        <section role="status"><Text as="p" type="supporting" wordBreak="break-word">{status}</Text></section>
      )}
    </VStack>
  );
}

export function SettingsModal({ settings, connected, command, close }: {
  settings: Settings; connected: Record<Environment, boolean>; command: Command; close: () => void;
}) {
  const [environment, setEnvironment] = useState(settings.environment);
  const [orderType, setOrderType] = useState(settings.orderType);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [leverage, setLeverage] = useState(String(settings.leverage));
  const [riskPercent, setRisk] = useState(String(settings.riskPercent));
  const [minConfidence, setConfidence] = useState(String(settings.minConfidence));
  const { busy, error, submit } = useSubmit(command, close);
  return (
    <Modal title="Trading settings" close={close} busy={busy}>
      <form onSubmit={(event) => void submit(event, { action: "settings", key, secret, settings: {
        environment, orderType, leverage: Number(leverage), riskPercent: Number(riskPercent), minConfidence: Number(minConfidence),
      } })}>
        <VStack gap={4}>
          <section className="trade-form-grid">
            <label>Bybit environment
              <select value={environment} onChange={(event) => {
                setEnvironment(event.target.value as Environment);
                setKey("");
                setSecret("");
              }}><option value="testnet">Testnet</option><option value="mainnet">Mainnet</option></select>
            </label>
            <label>Entry order
              <select value={orderType} onChange={(event) => setOrderType(event.target.value as OrderType)}>
                <option value="Limit">Limit (immediate-or-cancel)</option><option value="Market">Market</option>
              </select>
            </label>
          </section>
          <Text color="secondary" type="supporting">{connected[environment]
            ? "A key is saved for this environment. Leave both fields blank to keep it."
            : "Use a Bybit UTA key limited to contract Order and Position permissions."}</Text>
          <TextInput label="Bybit API key" type="password" value={key} onChange={setKey} autoComplete="off" />
          <TextInput label="Bybit API secret" type="password" value={secret} onChange={setSecret} autoComplete="new-password" />
          <ApiKeyPermissions key={environment} environment={environment} connected={connected[environment]} />
          <section className="trade-form-grid trade-risk-fields">
            <label>Leverage
              <input type="number" value={leverage} onChange={(event) => setLeverage(event.target.value)} min={1} max={5} required />
            </label>
            <label>Wallet risk %
              <input type="number" value={riskPercent} onChange={(event) => setRisk(event.target.value)}
                min={0.1} max={2} step="any" required />
            </label>
            <label>Confidence %
              <input type="number" value={minConfidence} onChange={(event) => setConfidence(event.target.value)}
                min={75} max={100} required />
            </label>
          </section>
          {error && <p className="trade-form-error" role="alert">{error}</p>}
          <HStack justify="end" gap={2}>
            <Button label="Cancel" onClick={close} variant="ghost" isDisabled={busy} />
            <Button label="Save settings" type="submit" variant="primary" isLoading={busy} />
          </HStack>
        </VStack>
      </form>
    </Modal>
  );
}
