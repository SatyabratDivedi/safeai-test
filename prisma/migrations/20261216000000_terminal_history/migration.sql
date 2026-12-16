ALTER TABLE tradepilot.closed_pnl ADD COLUMN details JSONB;

CREATE TABLE tradepilot.equity_samples (
  environment TEXT NOT NULL, account_id TEXT NOT NULL,
  bucket TIMESTAMPTZ NOT NULL, captured_at TIMESTAMPTZ NOT NULL,
  equity DOUBLE PRECISION NOT NULL, wallet DOUBLE PRECISION NOT NULL,
  realized DOUBLE PRECISION, unrealized DOUBLE PRECISION,
  PRIMARY KEY(environment, account_id, bucket)
);

CREATE TABLE tradepilot.signal_events (
  id BIGSERIAL PRIMARY KEY, environment TEXT NOT NULL, account_id TEXT NOT NULL,
  symbol TEXT NOT NULL, candle_close TIMESTAMPTZ NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decision JSONB, context JSONB, status TEXT NOT NULL, detail TEXT
);
CREATE INDEX signal_event_time ON tradepilot.signal_events(environment, account_id, id DESC);

-- Capture even transitions between dashboard polls. Only record committed changes.
CREATE FUNCTION tradepilot.record_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.status, OLD.detail, OLD.candle_close, OLD.decision)
      IS NOT DISTINCT FROM (NEW.status, NEW.detail, NEW.candle_close, NEW.decision) THEN
    RETURN NEW;
  END IF;
  INSERT INTO tradepilot.signal_events(environment, account_id, symbol, candle_close,
    captured_at, decision, status, detail)
  VALUES (NEW.environment, NEW.account_id, NEW.symbol, NEW.candle_close,
    clock_timestamp(), NEW.decision, NEW.status, NEW.detail);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Optional history must not roll back execution or order reconciliation.
  RAISE WARNING 'TradePilot signal history unavailable (%)', SQLSTATE;
  RETURN NEW;
END $$;
CREATE TRIGGER terminal_signal AFTER INSERT OR UPDATE ON tradepilot.current_signals
FOR EACH ROW EXECUTE FUNCTION tradepilot.record_transition();

CREATE FUNCTION tradepilot.record_pause() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tradepilot.signal_events(environment,account_id,symbol,candle_close,status,detail)
    SELECT OLD.environment,account_id,market,now(),'Paused','Automated entries paused. Exchange positions are unchanged.'
    FROM tradepilot.credentials CROSS JOIN unnest(ARRAY['BTCUSDT','ETHUSDT','SOLUSDT']) AS market
    WHERE environment = OLD.environment;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- The existing pause must still commit if the dashboard history write fails.
  RAISE WARNING 'TradePilot pause history unavailable (%)', SQLSTATE;
  RETURN NEW;
END $$;
CREATE TRIGGER terminal_pause AFTER UPDATE OF running ON tradepilot.bot
FOR EACH ROW WHEN (OLD.running AND NOT NEW.running) EXECUTE FUNCTION tradepilot.record_pause();
