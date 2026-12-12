-- Migration 046: Per-user Withdrawal Lock (Default: false = Withdrawal ON/Allowed)
-- Allows Admins to toggle withdrawal access ON or LOCKED (OFF) for any user or inviter.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS withdrawal_locked BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_users_withdrawal_locked ON public.users(withdrawal_locked);
