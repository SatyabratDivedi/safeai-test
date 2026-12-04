import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";

export const colorModes = ["light"] as const;

export const servicelensTheme = defineTheme({
  name: "servicelens",
  extends: neutralTheme,
  tokens: {
    "--color-accent": "#474ad6",
    "--color-accent-muted": "#eeedff",
    "--color-text-accent": "#3f3eba",
    "--color-icon-accent": "#474ad6",
    "--color-on-accent": "#ffffff",
    "--focus-outline-color": "#5356dd",
    "--color-background-body": "#f5f6fa",
    "--color-background-surface": "#ffffff",
    "--color-background-card": "#ffffff",
    "--color-background-muted": "#f4f5f9",
    "--color-border": "#dfe2eb",
    "--color-border-control": "#c5cbda",
    "--color-text-primary": "#1c2033",
    "--color-text-secondary": "#515b73",
  },
  localTokens: {
    "--rail-background": "#17192a",
    "--rail-selected": "#303353",
    "--rail-foreground": "#f4f5ff",
    "--rail-muted": "#b3b8d1",
    "--plot-bar": "#9499f0",
    "--plot-active": "#474ad6",
    "--insight-surface": "#f0efff",
    "--insight-border": "#dfdcf7",
    "--warning-foreground": "#8a4119",
    "--warning-surface": "#fff0df",
  },
  components: {
    card: { base: { borderRadius: "var(--radius-container)" } },
  },
});
