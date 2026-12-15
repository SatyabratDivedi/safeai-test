import { GeminiConfigError } from "./analysis.ts";

export function detail(error: unknown) {
  if (!(error instanceof Error)) return "Unexpected server error.";
  if (error.name === "TimeoutError") return "An upstream request timed out.";
  if (error instanceof GeminiConfigError) return error.message;
  // These errors contain endpoint names and codes only. Avoid dumping upstream bodies, SQL, or configuration.
  return /^(Bybit |MarginPad |Gemini |The analysis |Invalid analysis |Waiting for |Use a Unified |fetch failed)/.test(error.message)
    ? error.message : "Upstream data or trading storage is unavailable.";
}
