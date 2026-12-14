import { loadEnvFile } from "node:process";

export function loadTradingEnv() {
  for (const path of [".env.local", ".env"]) {
    try {
      loadEnvFile(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
