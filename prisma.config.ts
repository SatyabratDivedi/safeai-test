import { defineConfig } from "prisma/config";
import { loadTradingEnv } from "./lib/trading/env.ts";

loadTradingEnv();

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
url?.searchParams.set("schema", "tradepilot");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: url?.toString() },
});
