import { disconnectTradingDatabase } from "../lib/trading/database.ts";
import { loadTradingEnv } from "../lib/trading/env.ts";
import { bot } from "../lib/trading/store.ts";
import { runWorker } from "../lib/trading/worker.ts";

loadTradingEnv();

try {
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
  await bot();
  console.log("TradePilot worker is monitoring 5-minute candle closes.");
  await runWorker(stop.signal);
} catch (error) {
  console.error("TradePilot could not start. Check DATABASE_URL and run npm run trading:migrate.",
    (error as NodeJS.ErrnoException).code ?? "");
  process.exitCode = 1;
} finally {
  await disconnectTradingDatabase();
}
