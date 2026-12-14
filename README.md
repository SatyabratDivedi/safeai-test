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
| `TRADING_LIQUIDATION_HEATMAP` | Optional. Set to `false` to run the momentum strategy by itself. The worker otherwise uses MarginPad’s free public feed without an API key. |
| `TRADING_APP_ORIGIN` | Public HTTPS origin for a proxied deployment. For local development use `http://localhost:3000` or leave it unset. |

Run `npm run trading:migrate` once for the database. In separate terminals run `npm run dev` and `npm run trading:worker`. Open [TradePilot](http://localhost:3000), sign in, and open **Trading settings**. Choose Testnet and save a Bybit HMAC UTA key limited to derivatives **Order** and **Position** permissions. In Bybit, enable isolated margin and one-way positions, and keep auto-add margin off for the tracked markets. Then select **Start bot**. The dashboard and continuously running worker are separate processes and share the same database. Use `npm run build` and `npm start` for a production web process.

For an existing installation, stop the worker and run `npm run trading:migrate` before restarting the updated dashboard and worker. On the first run against a database created with the previous SQL setup, the command updates the existing `tradepilot` schema in place and records the Prisma baseline. Subsequent runs deploy pending Prisma migrations.

The database models are in [prisma/schema.prisma](prisma/schema.prisma). After changing the models, regenerate the client with `npx prisma generate`.

Restart the dashboard and worker after changing Gemini environment variables.

In **Trading settings → API key permissions**, use **Check dashboard IP** before saving a key. It looks up the dashboard server’s public IPv4 through ipify. Open Bybit API Management for the selected environment and bind that address to the key. If the trading worker uses a separate network, run `curl -fsS https://api.ipify.org` from the worker host or container and bind that address too. Then save the key and use **Check IP allowlist** to read its current bindings from Bybit.

## Execution behavior

- Keep the worker running across candle boundaries. It stores pre-open snapshots in memory, so a restart clears them. For example, a worker started at 14:07 can capture the 14:10 candle at 14:09:45. At 14:10, **Warming up** means that snapshot is ready for evaluation at 14:15. A missed capture or a feed error appears separately. The worker retries temporary network and server failures up to twice before the candle opens.
- The worker starts evaluations three seconds after each five-minute candle close. **Current signals** shows **Processing** while analysis runs and replaces each market’s result on the next cycle. The worker fetches up to 300 closed candles for indicator warmup and sends the latest 50 to the model. The model receives the current funding rate and the sum of funding rates settled over the previous 24 hours.
- The worker reads estimated short-liquidation clusters across exchanges from MarginPad 15 seconds before each five-minute candle opens. It watches the strongest short cluster within 6% above the prior Bybit close when it is the only cluster in range or at least twice the median of the other clusters in range. [MarginPad free heatmap API](https://marginpad.io/free-crypto-api/)
- With a prior close at 100 and a qualifying level at 105, the worker considers a short if the next Bybit candle reaches 105 and closes back below it. Take profit targets the pre-sweep close, and the stop goes a quarter of an ATR above the sweep high. The model confidence threshold and normal order risk checks still apply. A fresh snapshot with no qualifying level allows ordinary momentum analysis. If a snapshot is missing, stale, or invalid, the worker skips entries for that market until it can evaluate a complete candle with a fresh pre-open snapshot.
- **Filled entries** records signals once Bybit confirms a fill, including partial fills. Those entries retain the latest 100 candles from their evaluation. Existing databases keep their older evaluation rows, and the dashboard history lists entries with fills.
- The default entry is a limit order with immediate-or-cancel. Market entry is also available. Both request full-position, mark-price TP/SL in the entry request. The app recalculates reward-to-risk, enforces the tighter of the 1.5% and 2× ATR stop caps, and sizes against USDT balance, available isolated margin, fees, and instrument precision. The calculated risk is an estimate. Market fills and stop fills can slip.
- **Pause bot** prevents new order submissions after the control takes effect. An exchange request already underway can still fill, and open positions keep their existing TP/SL orders. A submission with an unknown outcome blocks new entries on that account while the worker reconciles it with Bybit.
- The dashboard checks for updates every five seconds. Closed PnL starts with a seven-day Bybit import for the connected account and tracked markets, then syncs incrementally. It includes manual closes reported by Bybit.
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
