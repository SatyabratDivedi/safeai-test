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
    "--color-background-body": "oklch(15% 0.006 255)",
    "--color-background-surface": "oklch(19% 0.008 255)",
    "--color-background-card": "oklch(19% 0.008 255)",
    "--color-background-muted": "oklch(23% 0.008 255)",
    "--color-border": "oklch(29% 0.011 255)",
    "--color-border-control": "oklch(43% 0.013 255)",
    "--color-text-primary": "oklch(96% 0.004 255)",
    "--color-text-secondary": "oklch(72% 0.016 255)",
    "--color-accent": "oklch(93% 0.006 255)",
    "--color-text-accent": "oklch(93% 0.006 255)",
    "--color-on-accent": "oklch(18% 0.008 255)",
    "--focus-outline-color": "oklch(80% 0.10 169)",
  },
  localTokens: {
    "--rail-background": "var(--color-background-body)",
    "--rail-selected": "var(--color-background-muted)",
    "--rail-foreground": "var(--color-text-primary)",
    "--rail-muted": "var(--color-text-secondary)",
    "--market-up": "oklch(82% 0.135 164)",
    "--market-down": "oklch(76% 0.14 20)",
    "--market-warning": "oklch(83% 0.12 83)",
    "--asset-btc": "oklch(83% 0.135 74)",
    "--asset-eth": "oklch(78% 0.125 282)",
    "--asset-sol": "oklch(82% 0.12 166)",
  },
});
