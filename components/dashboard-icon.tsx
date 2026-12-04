"use client";

import { Icon } from "@astryxdesign/core/Icon";
import { Activity, CalendarDays, Code2, Layers3, ListFilter, ShieldAlert, SlidersHorizontal, TrendingUp, Wallet } from "lucide-react";

const icons = { Activity, CalendarDays, Code2, Layers3, ListFilter, ShieldAlert, SlidersHorizontal, TrendingUp, Wallet };

export function DashboardIcon({ name, size = "sm" }: { name: keyof typeof icons; size?: "sm" | "md" | "lg" }) {
  return <Icon icon={icons[name]} size={size} />;
}
