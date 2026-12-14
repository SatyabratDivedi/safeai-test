BEGIN;
ALTER TABLE tradepilot.bot
  DROP CONSTRAINT IF EXISTS bot_risk_percent_check,
  ALTER COLUMN risk_percent SET DEFAULT 0.75;

-- Require a fresh start before a worker can submit orders at the updated risk cap.
UPDATE tradepilot.bot
SET risk_percent = 0.75, running = false,
    started_at = NULL, generation = generation + 1;

ALTER TABLE tradepilot.bot
  ADD CONSTRAINT bot_risk_percent_check CHECK (risk_percent = 0.75);
COMMIT;
