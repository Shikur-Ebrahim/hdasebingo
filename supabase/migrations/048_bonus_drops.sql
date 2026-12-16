-- Migration 048: Flash Bonus Drops & Scheduled User Bonus System
-- Admins can create instant ("Start Now") or scheduled bonus drops (default: first 10 users, 30 ETB to bonus_balance).
-- When active, users see the Bonus nav button next to Leaderboard + top Home attention banner.

CREATE TABLE IF NOT EXISTS public.bonus_drops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL DEFAULT '🎁 Special 30 ETB Gift! First 10 Players Only',
  subtitle TEXT NOT NULL DEFAULT 'Tap now to claim your gift before spots fill up!',
  title_am TEXT DEFAULT '🎁 ለመጀመሪያ 10 ተጫዋቾች 30 ብር ስጦታ!',
  subtitle_am TEXT DEFAULT 'ሳያመልጥዎ አሁኑኑ ይጫኑ እና ስጦታዎን ይውሰዱ!',
  reward_amount NUMERIC(10,2) NOT NULL DEFAULT 30 CHECK (reward_amount > 0),
  max_claims INTEGER NOT NULL DEFAULT 10 CHECK (max_claims >= 1),
  claimed_count INTEGER NOT NULL DEFAULT 0 CHECK (claimed_count >= 0),
  mode TEXT NOT NULL DEFAULT 'now' CHECK (mode IN ('now', 'scheduled')),
  starts_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMP WITH TIME ZONE NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('scheduled', 'active', 'completed', 'cancelled')),
  created_by TEXT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bonus_drop_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  drop_id UUID NOT NULL REFERENCES public.bonus_drops(id) ON DELETE CASCADE,
  telegram_id TEXT NOT NULL,
  amount NUMERIC(10,2) NOT NULL,
  first_name TEXT NULL,
  username TEXT NULL,
  claimed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE (drop_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS idx_bonus_drops_status ON public.bonus_drops(status);
CREATE INDEX IF NOT EXISTS idx_bonus_drops_starts_at ON public.bonus_drops(starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_bonus_drop_claims_drop_id ON public.bonus_drop_claims(drop_id);
CREATE INDEX IF NOT EXISTS idx_bonus_drop_claims_tid ON public.bonus_drop_claims(telegram_id);

ALTER TABLE public.bonus_drops ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_bonus_drops" ON public.bonus_drops;
CREATE POLICY "anon_bonus_drops" ON public.bonus_drops FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.bonus_drop_claims ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_bonus_drop_claims" ON public.bonus_drop_claims;
CREATE POLICY "anon_bonus_drop_claims" ON public.bonus_drop_claims FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.bonus_drops REPLICA IDENTITY FULL;
ALTER TABLE public.bonus_drop_claims REPLICA IDENTITY FULL;
