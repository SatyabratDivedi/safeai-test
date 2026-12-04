"use client";

import { LinkProvider } from "@astryxdesign/core/Link";
import { Theme } from "@astryxdesign/core/theme";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { servicelensTheme } from "../themes/servicelens.js";

function DashboardLink({ href, ...props }: ComponentProps<typeof Link>) {
  return <Link {...props} href={href} scroll={typeof href === "string" && href.startsWith("#")} />;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <Theme theme={servicelensTheme} mode="light">
      <LinkProvider component={DashboardLink}>{children}</LinkProvider>
    </Theme>
  );
}
