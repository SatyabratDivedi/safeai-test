import { readFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import { pool } from "../lib/trading/store.ts";
import { runWorker } from "../lib/trading/worker.ts";

for (const path of [".env.local", ".env"]) {
  try {
    loadEnvFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

try {
  if (process.argv.includes("--migrate")) {
    await pool().query(await readFile(new URL("../lib/trading/schema.sql", import.meta.url), "utf8"));
    console.log("TradePilot database is ready.");
  } else {
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    await pool().query("SELECT singleton FROM tradepilot.bot WHERE singleton");
    console.log("TradePilot worker is monitoring 5-minute candle closes.");
    await runWorker(stop.signal);
  }
} catch (error) {
  console.error("TradePilot could not start. Check DATABASE_URL and run npm run trading:migrate.",
    (error as NodeJS.ErrnoException).code ?? "");
  process.exitCode = 1;
} finally {
  if (process.env.DATABASE_URL) await pool().end();
}
