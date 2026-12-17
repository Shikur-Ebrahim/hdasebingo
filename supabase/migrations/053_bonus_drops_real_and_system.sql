-- Migration 053: Separate Real vs System Player Quotas on Bonus Drops
-- Defaults: 10 Real Players + 10 System Players = 20 Total Announced Spots

ALTER TABLE public.bonus_drops
  ADD COLUMN IF NOT EXISTS real_max_claims INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS system_max_claims INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS real_claimed_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS system_claimed_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.bonus_drop_claims
  ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS system_player_id UUID NULL;

CREATE INDEX IF NOT EXISTS idx_bonus_drop_claims_is_system ON public.bonus_drop_claims(drop_id, is_system);
