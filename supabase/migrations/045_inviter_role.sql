-- Migration 045: Inviter Role & 85% Playthrough Commission System
-- 1. Allow 'inviter' in public.users.role
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check CHECK (
  role = ANY (ARRAY['admin'::text, 'worker'::text, 'agent'::text, 'promoter'::text, 'inviter'::text, 'user'::text])
);

-- 2. Default inviter commission percentage on users (default 10%)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS inviter_commission_rate NUMERIC(5,2) NOT NULL DEFAULT 10;

-- 3. Track per-deposit inviter commissions (10% default into main_balance after 85% cartela playthrough)
CREATE TABLE IF NOT EXISTS public.inviter_commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inviter_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  inviter_telegram_id TEXT NOT NULL,
  invited_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  invited_telegram_id TEXT NOT NULL,
  deposit_id UUID NOT NULL UNIQUE,
  deposit_amount NUMERIC(12,2) NOT NULL CHECK (deposit_amount > 0),
  commission_rate NUMERIC(5,2) NOT NULL DEFAULT 10,
  commission_amount NUMERIC(12,2) NOT NULL CHECK (commission_amount >= 0),
  required_wager NUMERIC(12,2) NOT NULL CHECK (required_wager >= 0),
  wagered_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (wagered_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'released', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_inviter_commissions_inviter ON public.inviter_commissions(inviter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inviter_commissions_inviter_tg ON public.inviter_commissions(inviter_telegram_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inviter_commissions_invited_tg ON public.inviter_commissions(invited_telegram_id, status, created_at ASC);

ALTER TABLE public.inviter_commissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon_inviter_commissions" ON public.inviter_commissions;
CREATE POLICY "anon_inviter_commissions" ON public.inviter_commissions FOR ALL TO anon USING (true) WITH CHECK (true);

ALTER TABLE public.inviter_commissions REPLICA IDENTITY FULL;
