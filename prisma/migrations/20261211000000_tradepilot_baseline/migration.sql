BEGIN;
CREATE SCHEMA IF NOT EXISTS tradepilot;
REVOKE ALL ON SCHEMA tradepilot FROM PUBLIC;

CREATE TABLE IF NOT EXISTS tradepilot.bot (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  environment text NOT NULL DEFAULT 'testnet' CHECK (environment IN ('testnet', 'mainnet')),
  leverage integer NOT NULL DEFAULT 3 CHECK (leverage BETWEEN 1 AND 5),
  risk_percent double precision NOT NULL DEFAULT 1 CHECK (risk_percent BETWEEN 0.1 AND 2),
  min_confidence integer NOT NULL DEFAULT 75 CHECK (min_confidence BETWEEN 75 AND 100),
  order_type text NOT NULL DEFAULT 'Limit' CHECK (order_type IN ('Limit', 'Market')),
  running boolean NOT NULL DEFAULT false,
  generation integer NOT NULL DEFAULT 0,
  started_at timestamptz,
  worker_at timestamptz
);
INSERT INTO tradepilot.bot (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS tradepilot.credentials (
  environment text PRIMARY KEY CHECK (environment IN ('testnet', 'mainnet')),
  account_id text NOT NULL,
  sealed text NOT NULL,
  can_trade boolean NOT NULL
);

CREATE TABLE IF NOT EXISTS tradepilot.snapshots (
  environment text NOT NULL,
  account_id text NOT NULL,
  captured_at timestamptz NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (environment, account_id)
);

CREATE TABLE IF NOT EXISTS tradepilot.evaluations (
  environment text NOT NULL,
  account_id text NOT NULL,
  symbol text NOT NULL CHECK (symbol IN ('BTCUSDT', 'ETHUSDT', 'SOLUSDT')),
  candle_close timestamptz NOT NULL,
  generation integer NOT NULL,
  snapshot jsonb,
  decision jsonb,
  status text NOT NULL DEFAULT 'Analyzing',
  detail text,
  PRIMARY KEY (environment, account_id, candle_close, symbol)
);

CREATE TABLE IF NOT EXISTS tradepilot.current_signals (
  environment text NOT NULL,
  account_id text NOT NULL,
  symbol text NOT NULL CHECK (symbol IN ('BTCUSDT', 'ETHUSDT', 'SOLUSDT')),
  candle_close timestamptz NOT NULL,
  generation integer NOT NULL,
  decision jsonb,
  status text NOT NULL,
  detail text,
  PRIMARY KEY (environment, account_id, symbol)
);

INSERT INTO tradepilot.current_signals (environment, account_id, symbol, candle_close, generation, decision, status, detail)
SELECT DISTINCT ON (e.symbol) e.environment, e.account_id, e.symbol, e.candle_close, e.generation, e.decision,
  CASE WHEN e.status = 'Analyzing' THEN 'Interrupted' ELSE e.status END, e.detail
FROM tradepilot.bot b
JOIN tradepilot.credentials c ON c.environment = b.environment
JOIN tradepilot.evaluations e ON e.environment = c.environment AND e.account_id = c.account_id AND e.generation = b.generation
ORDER BY e.symbol, e.candle_close DESC
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS tradepilot.orders (
  link_id text PRIMARY KEY,
  environment text NOT NULL,
  account_id text NOT NULL,
  symbol text NOT NULL,
  candle_close timestamptz NOT NULL,
  plan jsonb NOT NULL,
  evaluation jsonb,
  status text NOT NULL DEFAULT 'Staged',
  order_id text,
  filled_quantity text,
  avg_price text,
  settled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment, account_id, candle_close, symbol)
);
ALTER TABLE tradepilot.orders
  ADD COLUMN IF NOT EXISTS evaluation jsonb,
  DROP CONSTRAINT IF EXISTS orders_environment_account_id_candle_close_symbol_fkey;
CREATE INDEX IF NOT EXISTS pending_orders ON tradepilot.orders (environment, account_id) WHERE NOT settled;

CREATE TABLE IF NOT EXISTS tradepilot.closed_pnl (
  environment text NOT NULL,
  account_id text NOT NULL,
  symbol text NOT NULL,
  order_id text NOT NULL,
  closed_at timestamptz NOT NULL,
  quantity double precision NOT NULL,
  pnl double precision NOT NULL,
  PRIMARY KEY (environment, account_id, symbol, order_id)
);
CREATE INDEX IF NOT EXISTS closed_pnl_time ON tradepilot.closed_pnl (environment, account_id, closed_at DESC);

CREATE TABLE IF NOT EXISTS tradepilot.pnl_sync (
  environment text NOT NULL,
  account_id text NOT NULL,
  symbol text NOT NULL,
  through timestamptz NOT NULL,
  PRIMARY KEY (environment, account_id, symbol)
);
COMMIT;
