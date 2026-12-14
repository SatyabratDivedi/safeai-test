import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import pg from "pg";
import { loadTradingEnv } from "../lib/trading/env.ts";

const baseline = "20261211000000_tradepilot_baseline";
const require = createRequire(import.meta.url);
const prismaPackage = require.resolve("prisma/package.json");
const prisma = resolve(dirname(prismaPackage), require(prismaPackage).bin.prisma);

function migrate(...args: string[]) {
  return new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, [prisma, "migrate", ...args], { stdio: "inherit" });
    child.once("error", fail);
    child.once("exit", (code, signal) => {
      if (code === 0) done();
      else fail(new Error(`Prisma migrate ${args[0]} failed (${signal ?? code}).`));
    });
  });
}

loadTradingEnv();

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is missing.");

const parsedUrl = new URL(connectionString);
if (
  (parsedUrl.hostname.endsWith(".pooler.supabase.com") && parsedUrl.port === "6543") ||
  parsedUrl.searchParams.get("pgbouncer") === "true"
) {
  console.error(
    "TradePilot migration failed.",
    "DATABASE_URL uses a transaction pooler (port 6543 / pgbouncer=true), which breaks session advisory locks. Use the Session pooler (port 5432) or Direct connection.",
  );
  process.exit(1);
}

const db = new pg.Client({ connectionString, connectionTimeoutMillis: 4_000 });
let locked = false;
try {
  await db.connect();
  const { rows: [state] } = await db.query<{ locked: boolean; legacy: boolean; hasMigrationTable: boolean }>(`
    SELECT pg_try_advisory_lock(hashtext('tradepilot:migrate')) AS locked,
      to_regclass('tradepilot._prisma_migrations') IS NOT NULL AS "hasMigrationTable",
      (
        SELECT count(*) = 7
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'tradepilot' AND c.relkind = 'r'
          AND c.relname IN ('bot', 'credentials', 'snapshots', 'evaluations', 'orders', 'closed_pnl', 'pnl_sync')
      ) AS legacy
  `);
  locked = state.locked;
  if (!locked) throw new Error("Another TradePilot migration is running.");

  // Prisma can create an empty history table before it has any migrations to track.
  const hasHistory = state.hasMigrationTable &&
    (await db.query("SELECT 1 FROM tradepilot._prisma_migrations LIMIT 1")).rowCount !== 0;
  if (state.legacy && !hasHistory) {
    const sql = await readFile(new URL(`../prisma/migrations/${baseline}/migration.sql`, import.meta.url), "utf8");
    await db.query(sql);
    await migrate("resolve", "--applied", baseline);
  }
  await migrate("deploy");
} catch (error) {
  console.error("TradePilot migration failed.", (error as { code?: string }).code ?? (error as Error).message);
  process.exitCode = 1;
} finally {
  if (locked) {
    await db.query("SELECT pg_advisory_unlock(hashtext('tradepilot:migrate'))").catch(() => {});
  }
  await db.end().catch(() => {});
}
