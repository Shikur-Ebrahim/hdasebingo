-- 060_deposit_method_schedules.sql
-- Support 0-24h EAT (UTC+3) shift schedules per deposit method / worker account

ALTER TABLE deposit_methods
  ADD COLUMN IF NOT EXISTS start_hour SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS end_hour SMALLINT NOT NULL DEFAULT 24;

UPDATE deposit_methods
SET start_hour = COALESCE(start_hour, 0),
    end_hour = COALESCE(end_hour, 24)
WHERE start_hour IS NULL OR end_hour IS NULL;
