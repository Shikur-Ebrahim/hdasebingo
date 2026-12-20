-- 059_user_phone_onboarding.sql
-- Store user phone numbers and official Telegram group join verification status

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_number TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_updated_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_group BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_group_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_phone_number ON users(phone_number);

-- Backfill phone_number for existing PWA phone-registered users (telegram_id = 2519xxxxxxxx / 2517xxxxxxxx)
UPDATE users
SET phone_number = '+' || telegram_id,
    phone_updated_at = COALESCE(phone_updated_at, created_at, NOW())
WHERE phone_number IS NULL
  AND telegram_id ~ '^251[79][0-9]{8}$';
