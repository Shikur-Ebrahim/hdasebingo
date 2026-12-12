-- Migration 047: Social Media Campaign Links & Attribution Tracking
-- Generates sequential numbered bot tracking links (?start=1, ?start=2, ...)
-- and tracks started users, deposits, and games played per promoter/campaign.

CREATE TABLE IF NOT EXISTS public.social_media_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code INTEGER UNIQUE NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'facebook',
  promoter_name TEXT NULL,
  clicks_count INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_social_media_campaigns_code ON public.social_media_campaigns(code);

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS social_campaign_code INTEGER NULL,
  ADD COLUMN IF NOT EXISTS total_games INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_wagered NUMERIC(14,2) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_users_social_campaign_code ON public.users(social_campaign_code);

ALTER TABLE public.social_media_campaigns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_social_campaigns" ON public.social_media_campaigns;
CREATE POLICY "anon_social_campaigns" ON public.social_media_campaigns FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.social_media_campaigns REPLICA IDENTITY FULL;
