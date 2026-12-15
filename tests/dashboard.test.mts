import assert from "node:assert/strict";
import test from "node:test";
import { dashboardSnapshot } from "../lib/trading/dashboard.ts";
import { seal } from "../lib/trading/store.ts";
import { freshnessMs, intervalMs, symbols } from "../lib/trading/types.ts";

test("fresh worker data is reused without calling Bybit", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.error());
  const stored = { updatedAt: Date.now(), issues: [], balance: null, assets: [] };
  assert.equal(await dashboardSnapshot(stored, "mainnet"), stored);
  assert.equal(fetch.mock.callCount(), 0);
});

test("stale data triggers only read requests, keeping public charts when account access fails", async t => {
  const previous = process.env.TRADING_ENCRYPTION_KEY;
  process.env.TRADING_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64");
  t.after(() => {
    if (previous === undefined) delete process.env.TRADING_ENCRYPTION_KEY;
    else process.env.TRADING_ENCRYPTION_KEY = previous;
  });
  const sealed = seal({ key: "test", secret: "secret" }, "testnet", "1");
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    calls.push(`${init.method} ${url.host}${url.pathname}`);
    const symbol = url.searchParams.get("symbol");
    const end = Number(url.searchParams.get("end")) + 1;
    const ok = (result: object) => Response.json({ retCode: 0, time: Date.now(), result });
    if (url.pathname === "/v5/market/kline") {
      return ok({ symbol, list: Array.from({ length: 300 }, (_, i) =>
        [String(end - (i + 1) * intervalMs), "100", "101", "99", "100", "10"]) });
    }
    if (url.pathname === "/v5/account/info") return ok({ marginMode: "ISOLATED_MARGIN" });
    if (url.pathname === "/v5/account/wallet-balance") return Response.json({ retCode: 10010 });
    return ok({ list: [] });
  });
  const stored = { updatedAt: Date.now() - freshnessMs, issues: [], assets: [],
    balance: { wallet: 500, equity: 500, available: 500 } };
  const result = await dashboardSnapshot(stored, "testnet", { environment: "testnet", accountId: "1", sealed, canTrade: true });
  assert.ok(result.updatedAt > stored.updatedAt);
  assert.equal(result.balance, null);
  assert.match(result.issues[0], /allowlist/);
  assert.equal(result.assets.length, symbols.length);
  for (const asset of result.assets) {
    assert.equal(asset.candles.length, 300);
    assert.deepEqual(asset.positions, []);
  }
  assert.ok(calls.every(call => call.startsWith("GET api-testnet.bybit.com/")));
});

test("a missing snapshot without a connected account only requests public market data", async t => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    paths.push(url.pathname);
    return new Response(null, { status: 403 });
  });
  const result = await dashboardSnapshot(null, "mainnet");
  assert.ok(paths.length > 0 && paths.every(path => path.startsWith("/v5/market/")));
  assert.match(result.issues[0], /HTTP 403/);
  assert.equal(result.balance, null);
  assert.ok(result.assets.every(asset => asset.positions === null));
});
