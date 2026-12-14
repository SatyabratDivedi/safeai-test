import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";

export const colorModes = ["dark"] as const;

export const tradepilotTheme = defineTheme({
  name: "tradepilot",
  extends: neutralTheme,
  tokens: {
    "--font-family-body": '"Geist Variable", system-ui, sans-serif',
    "--font-family-heading": '"Geist Variable", system-ui, sans-serif',
    "--font-family-code": '"Geist Mono Variable", monospace',
    "--color-background-body": "oklch(14.8% 0.012 265)",
    "--color-background-surface": "oklch(19.5% 0.015 265)",
    "--color-background-card": "oklch(19.5% 0.015 265)",
    "--color-background-muted": "oklch(24.5% 0.019 265)",
    "--color-border": "oklch(30% 0.019 265)",
    "--color-border-control": "oklch(43% 0.013 255)",
    "--color-text-primary": "oklch(96% 0.004 255)",
    "--color-text-secondary": "oklch(72% 0.025 262)",
    "--color-accent": "oklch(77% 0.125 267)",
    "--color-text-accent": "oklch(77% 0.125 267)",
    "--color-on-accent": "oklch(18% 0.008 255)",
    "--focus-outline-color": "oklch(77% 0.125 267)",
  },
  localTokens: {
    "--rail-background": "var(--color-background-body)",
    "--rail-selected": "var(--color-background-muted)",
    "--rail-foreground": "var(--color-text-primary)",
    "--rail-muted": "var(--color-text-secondary)",
    "--market-up": "oklch(80% 0.15 164)",
    "--market-down": "oklch(74% 0.18 16)",
    "--market-warning": "oklch(83% 0.12 83)",
    "--asset-btc": "oklch(78% 0.168 65)",
    "--asset-eth": "oklch(62% 0.185 268)",
    "--wave-peak": "oklch(89% 0.065 257)",
    "--wave-deep": "oklch(52% 0.235 266)",
    "--wave-line": "oklch(68% 0.184 263)",
    "--sol-violet": "oklch(61% 0.235 299)",
    "--coin-ink": "white",
    "--coin-base": "black",
    "--asset-sol": "oklch(82% 0.12 166)",
  },
});
