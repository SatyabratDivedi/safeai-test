BEGIN;
ALTER TABLE tradepilot.bot
  DROP CONSTRAINT IF EXISTS bot_leverage_check,
  DROP CONSTRAINT IF EXISTS bot_risk_percent_check,
  ALTER COLUMN leverage SET DEFAULT 10,
  ALTER COLUMN risk_percent SET DEFAULT 2.5;

-- Require a fresh start before a worker can submit orders at the new leverage.
UPDATE tradepilot.bot
SET leverage = 10, risk_percent = 2.5, running = false,
    started_at = NULL, generation = generation + 1;

ALTER TABLE tradepilot.bot
  ADD CONSTRAINT bot_leverage_check CHECK (leverage = 10),
  ADD CONSTRAINT bot_risk_percent_check CHECK (risk_percent = 2.5);
COMMIT;
