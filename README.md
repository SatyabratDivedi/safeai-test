# TradePilot

TradePilot is a Next.js dashboard and Node.js worker for Bybit USDT perpetuals. It monitors BTCUSDT, ETHUSDT, and SOLUSDT, shows the latest AI signal for each market, and tracks filled entries and realized PnL in Supabase PostgreSQL through Prisma.

## Run locally

Use Node.js 22.13 or later. Run `npm ci` to install dependencies and generate Prisma Client. Add these values to `.env.local` for the dashboard, worker, and Prisma Migrate.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase PostgreSQL connection string from **Connect → Direct connection** or **Session pooler** (port 5432). The worker uses session advisory locks. |
| `TRADING_ENCRYPTION_KEY` | Base64-encoded 32-byte key. Generate it with `openssl rand -base64 32` and keep it stable across restarts. |
| `TRADING_ADMIN_PASSWORD` | A strong dashboard password of at least 24 characters. Generate one with `openssl rand -hex 24`. |
| `GEMINI_API_KEY` | Required Gemini API key from Google AI Studio. |
| `GEMINI_MODEL` | Required Gemini model ID with structured output support, such as `gemini-3.5-flash-lite`. |
| `TRADING_LIQUIDATION_HEATMAP` | Optional. Set to `false` to omit liquidation context from worker analysis. The worker otherwise uses MarginPad’s free public feed without an API key. |
| `TRADING_APP_ORIGIN` | Public HTTPS origin for a proxied deployment. For local development use `http://localhost:3000` or leave it unset. |

Run `npm run trading:migrate` once for the database. In separate terminals run `npm run dev` and `npm run trading:worker`. Open [TradePilot](http://localhost:3000), sign in, and open **Trading settings**. Choose Testnet and save a Bybit HMAC UTA key limited to derivatives **Order** and **Position** permissions. In Bybit, enable isolated margin and one-way positions, and keep auto-add margin off for the tracked markets. Then select **Start bot**. The dashboard and continuously running worker are separate processes and share the same database. Use `npm run build` and `npm start` for a production web process.

For an existing installation, stop the worker and run `npm run trading:migrate` before restarting the updated dashboard and worker. On the first run against a database created with the previous SQL setup, the command updates the existing `tradepilot` schema in place and records the Prisma baseline. Subsequent runs deploy pending Prisma migrations.

The database models are in [prisma/schema.prisma](prisma/schema.prisma). After changing the models, regenerate the client with `npx prisma generate`.

Restart the dashboard and worker after changing Gemini environment variables.

In **Trading settings → API key permissions**, use **Check dashboard IP** before saving a key. It looks up the dashboard server’s public IPv4 through ipify. Open Bybit API Management for the selected environment and bind that address to the key. If the trading worker uses a separate network, run `curl -fsS https://api.ipify.org` from the worker host or container and bind that address too. Then save the key and use **Check IP allowlist** to read its current bindings from Bybit.

## Terminal

For a read-only local preview, run `npm run dev` and open [TradePilot](http://localhost:3000) signed out. No worker, credentials or database are needed to view public markets. The portfolio preview uses the existing twelve-month historical strategy simulation, in USDT before fees and funding. Its time filters end at the last simulated UTC close. Backtest equity is closed-trade cash, without intratrade mark-to-market values.

- The browser shares one Bybit public linear WebSocket across the chart, watchlist, order book and trade tape. The selected feed follows the authenticated account. Signed-out data and the five-minute public technical screen use Bybit public Mainnet prices. Instrument search never expands the three-market execution allowlist.
- The chart interval is independent of the hourly bot. Indicators are read-only. VWAP uses rolling 20-bar typical price and volume. Bollinger Bands use 20 closes and two population standard deviations. The worker's prior 20-hour Donchian levels appear only with recorded analysis. Entry markers represent worker fill confirmation time. Heatmap data remains optional.
- The terminal migration adds minute wallet observations, copies committed signal transitions into an event log and adds nullable closed-trade details. It does not reconstruct past balances. Regenerate Prisma Client and apply pending migrations during a planned upgrade with the worker stopped. The web process alone never captures portfolio history or advances the heartbeat.
- Private performance starts at the first actual sample in the selected window. Total P&L is the change in cumulative realized plus the change in unrealized USDT P&L. Wallet transfers do not enter that calculation. ROI divides by observed opening equity. Drawdown measures the decline from the running peak of opening equity plus trading P&L. The equity chart itself includes transfers. Trade counts use unique Bybit close orders on synced markets, including manual closes. The display caps history at 5,000 closes and suppresses incomplete statistics.
- Orders and the USDT transaction log use authenticated server reads. The history window is seven days, with up to 2,000 records per feed. Fees and signed funding are informational and require ledger coverage. Trading P&L is never charged twice. Complex or unmatched trades leave entry timestamps, funding and AI links unavailable. The worker log retains its latest 150 transitions in the UI. Desktop and sound alerts are opt-in per open session.
- Pause, Stop and Emergency Stop all use the existing pause action. Stop adds confirmation and Emergency Stop requests a pause immediately. None cancels orders, closes positions or terminates the worker process. Use Bybit separately to manage existing positions.

## Production deployment

The Vercel web deployment uses Mumbai (`bom1`) in [vercel.json](vercel.json). [Bybit rejects API requests from US and mainland China IPs](https://bybit-exchange.github.io/docs/v5/guide). After deployment, check that `/api/backtest` returns a year of daily results and `/api/market-overview` includes all three symbols. Both use public Bybit data without a trading key.

Run `npm run trading:worker` as a separate, continuously running Node service with the same database and encryption key as the dashboard. Check the bot's saved running state before restarting the worker. A running bot can resume trading on startup. The worker handles evaluations, automated orders, reconciliation, and PnL sync.

After sign-in, the dashboard reads directly from Bybit if the worker snapshot is missing or at least 45 seconds old. These reads do not update the worker heartbeat or enable automated trading. For IP-restricted keys, use stable outbound addresses for both services and allowlist them in Bybit. On Vercel, a single dashboard IP lookup may change between requests. See [Vercel Static IPs](https://vercel.com/docs/networking/static-ips). If Bybit rejects the dashboard IP, public charts can load while wallet and position reads fail.

## Execution behavior

- The worker starts evaluations three seconds after each hourly close. **Current signals** shows **Processing** while analysis runs and replaces each market’s result on the next cycle. The worker fetches up to 300 closed candles for indicator warmup and sends the latest 50 to the model. The model receives the current funding rate and the sum of funding rates settled over the previous 24 hours.
- Every weekday hourly close is evaluated for LONG and SHORT breakouts with four-hour trend confirmation. Gemini considers price structure, EMA, MACD, RSI and volume. The worker preserves the model’s reasoning and checks its proposed orders against the usual risk limits.
- A separate task requests [MarginPad estimates](https://marginpad.io/free-crypto-api/) 15 seconds before each close. For that close only, Gemini receives the price and estimated notional of the largest available cluster on each side as optional context. Missing, stale, empty or failed snapshots do not delay analysis or block entries. No liquidation touch or reversal is required. The chart refreshes independently and shows both peaks across its full snapshot, even outside the visible range.
- **Filled entries** records signals once Bybit confirms a fill, including partial fills. Those entries retain the latest 100 candles from their evaluation. Existing databases keep their older evaluation rows, and the dashboard history lists entries with fills.
- The default entry is a limit order with immediate-or-cancel. Market entry is also available. Both request full-position, mark-price TP/SL in the entry request. The app recalculates reward-to-risk, enforces the tighter of the 2.2% and 2× ATR stop caps, and sizes against USDT balance, available isolated margin, fees, and instrument precision. Margin is capped at 10% of the lower of USDT wallet balance and equity at 10× leverage. Estimated risk is capped at 0.75% of that account base. Quantity rounds down and can shrink for available funds, fee reserves or exchange limits. Estimated loss including fees and a slippage allowance must fit within 25% of the planned margin ($25 on $100 margin for a $1,000 account). Actual fills can slip beyond this limit.
- When upgrading, stop the old worker and run `npm run trading:migrate` before starting the updated worker. The previous fixed-risk migration pauses the bot for review. The terminal history migration does not change the bot state. Existing positions retain their exchange orders.
- **Pause bot** prevents new order submissions after the control takes effect. An exchange request already underway can still fill, and open positions keep their existing TP/SL orders. A submission with an unknown outcome blocks new entries on that account while the worker reconciles it with Bybit.
- The signed-in dashboard checks for updates every five seconds. Closed PnL starts with a seven-day Bybit import for the connected account and tracked markets, then syncs incrementally. It includes manual closes reported by Bybit.
- Testnet is selected by default. Mainnet requires its own credentials and confirmation when starting the bot.

Run `npm test` for the candle, risk, and data-handling tests.

## ServiceLens usage API


`GET /api/usage` returns `data`, `pagination`, `filters`, `summary`, `insight`, and `dataset` metadata. Each row contains the date, service, region, requests, errors, p95 latency in milliseconds, and cost in USD.

| Parameter | Behavior |
|---|---|
| `service` | Exact service name, case-insensitive |
| `from`, `to` | Inclusive ISO dates in `YYYY-MM-DD` format |
| `q` | Case-insensitive search. Each whitespace-separated term must match the service, region, or ISO date |
| `page` | Positive integer, default 1. Out-of-range pages return the last available page |
| `pageSize` | Positive integer, default 50, maximum 200 |

Rows are sorted by date descending, then service and region ascending. Summary and insight cover all matching rows. The API returns HTTP 400 for invalid dates or pagination values.

```sh
curl 'http://localhost:3000/api/usage?service=payments-api&from=2026-10-01&to=2026-10-15&q=ap-south-1'
```

## Data handling

The original assignment download is stored in [data/service-usage.json](data/service-usage.json). Replace that file with a new JSON array using the same schema and restart the development server or rebuild for production.

- Service and region names are trimmed and lowercased. Identical readings are counted once, which leaves 240 records from the 241 source rows.
- The two distinct `payments-api` readings on October 19 in `ap-south-1` are both included. The file does not establish which reading is authoritative.
- The table shows a dash for missing p95 latency. The API returns `null` for those readings.
- Negative costs are included in net spend. The app sums costs in cents. Error rate is total errors divided by total requests and is unavailable when total requests are zero.
