"use client";

import { useEffect, useRef, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { Bell, Sparkles, X } from "lucide-react";
import type { ActivityEvent } from "../../lib/trading/events";
import type { Dashboard } from "../../lib/trading/types";
import { localTime, money, signed, tone } from "./format";
import { Modal } from "./controls";

type Notice = { id: string; at: number; message: string; color: string };

export function Notifications({
  data,
  events,
  live,
  networkError,
  awaitingLedger,
}: {
  data: Dashboard | null;
  events: ActivityEvent[];
  live: boolean;
  networkError: boolean;
  awaitingLedger: boolean;
}) {
  const [open, show] = useState(false);
  const [sound, enableSound] = useState(false);
  const [desktop, enableDesktop] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<Notice[]>([]);
  const [toast, setToast] = useState<Notice>();
  const seen = useRef(new Set<string>());
  const previous = useRef<{ live: boolean; failed: boolean; running: boolean }>(null);
  const audio = useRef<AudioContext | null>(null);
  const failed =
    networkError ||
    !!(
      data?.connected[data.settings.environment] &&
      (!data.snapshot?.balance || data.snapshot.assets.some((a) => !a.positions))
    );
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), 5500);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!data?.authenticated || !data.scope) return;
    const prev = previous.current;
    previous.current = { live, failed, running: data.running };
    const next: Notice[] = [];
    function add(message: string, color: string, id = message + Date.now(), at = Date.now()) {
      next.push({ id, at, message, color });
    }
    if (prev && prev.live !== live)
      add(live ? "Worker reconnected" : "Worker disconnected", live ? "trade-positive" : "trade-negative");
    if (prev && !prev.failed && failed) add("Account connection interrupted", "trade-negative");
    if (prev?.running && !data.running) add("Automated entries paused", "trade-warning");
    for (const e of events) {
      if (seen.current.has(e.id)) continue;
      // Give the refreshed ledger one chance to identify the exit. On failure report a generic close.
      if (prev && e.tag === "EXIT" && awaitingLedger) continue;
      seen.current.add(e.id);
      const asset = e.symbol.slice(0, -4);
      if (e.pnl != null) add("Closed " + asset + " · " + e.tag + " " + signed(e.pnl, " USDT"), tone(e.pnl), e.id, e.at);
      else if (e.tag === "LONG" || e.tag === "SHORT")
        add(asset + " " + e.tag + " · " + e.text, tone(e.tag === "LONG" ? 1 : -1), e.id, e.at);
      else if (e.tag === "ERROR" || e.tag === "RISK BLOCKED")
        add(asset + " · " + e.tag + " · " + e.text, e.tag === "ERROR" ? "trade-negative" : "trade-warning", e.id, e.at);
    }
    if (seen.current.size > 1000) seen.current = new Set([...seen.current].slice(-500));
    if (!next.length) return;
    setHistory((old) => [...next, ...old].sort((a, b) => b.at - a.at).slice(0, 60));
    if (!prev) return; // Populate history quietly on first sign-in.
    setToast(next[0]);
    if (desktop && Notification.permission === "granted")
      for (const n of next) {
        try {
          new Notification("TradePilot AI", { body: n.message, tag: data.scope + n.id });
        } catch {
          setError("Desktop alerts unavailable in this browser.");
        }
      }
    if (sound && audio.current) {
      const ctx = audio.current;
      const osc = ctx.createOscillator(),
        gain = ctx.createGain();
      osc.frequency.value = 590;
      gain.gain.value = 0.04;
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    }
  }, [events, live, data, failed, sound, desktop, awaitingLedger]);
  return (
    <>
      <button className="tool" aria-label="Notifications" onClick={() => show(true)}>
        <Bell size={17} />
      </button>
      {toast && (
        <HStack gap={3} align="center" role="status" className="terminal-toast">
          <Sparkles size={22} />
          <VStack gap={1}>
            <strong>TradePilot AI</strong>
            <b className={toast.color}>{toast.message}</b>
            {data?.snapshot?.balance && <small>Wallet {money(data.snapshot.balance.wallet)} USDT</small>}
          </VStack>
          <button className="tool push" aria-label="Dismiss" onClick={() => setToast(undefined)}>
            <X size={14} />
          </button>
        </HStack>
      )}
      {open && (
        <Modal title="Notifications" busy={false} close={() => show(false)}>
          <label>
            <input
              type="checkbox"
              disabled={!data?.authenticated}
              checked={desktop}
              onChange={async (e) => {
                setError("");
                if (!e.target.checked) return enableDesktop(false);
                try {
                  const allowed = "Notification" in window && (await Notification.requestPermission()) === "granted";
                  enableDesktop(allowed);
                  if (!allowed) setError("Desktop permission unavailable or denied.");
                } catch {
                  setError("Desktop alerts unavailable.");
                }
              }}
            />{" "}
            Desktop notifications
          </label>
          <label>
            <input
              type="checkbox"
              disabled={!data?.authenticated}
              checked={sound}
              onChange={(e) => {
                try {
                  audio.current ??= new AudioContext();
                  void audio.current.resume();
                  enableSound(e.target.checked);
                } catch {
                  setError("Sound unavailable.");
                }
              }}
            />{" "}
            Sound
          </label>
          <small>Alerts run while this tab is open and signed in. Preferences apply to this session.</small>
          {error && <small role="alert">{error}</small>}
          <strong>Recent alerts</strong>
          {!history.length && <small>No notifications in this session</small>}
          {history.map((n) => (
            <HStack key={n.id} gap={2}>
              <time>{localTime(n.at)}</time>
              <small className={n.color}>{n.message}</small>
            </HStack>
          ))}
        </Modal>
      )}
    </>
  );
}
