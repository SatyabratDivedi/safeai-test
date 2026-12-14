"use client";

import { LinkProvider } from "@astryxdesign/core/Link";
import { Theme } from "@astryxdesign/core/theme";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { tradepilotTheme } from "../themes/tradepilot.js";

function DashboardLink({ href, ...props }: ComponentProps<typeof Link>) {
  return <Link {...props} href={href} scroll={typeof href === "string" ? !href.startsWith("/?") : true} />;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <Theme theme={tradepilotTheme} mode="dark">
      <LinkProvider component={DashboardLink}>{children}</LinkProvider>
    </Theme>
  );
}
