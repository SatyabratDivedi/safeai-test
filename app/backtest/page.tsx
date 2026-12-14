import type { Metadata } from "next";
import { Backtest } from "../../components/trading/backtest";

export const metadata: Metadata = {
  title: "TradePilot · 12-month trade backtest",
  description: "Simulated 12-month hourly breakout backtest for Bybit BTC, ETH, and SOL perpetuals with daily trade details.",
};

export default function BacktestPage() {
  return <Backtest />;
}
