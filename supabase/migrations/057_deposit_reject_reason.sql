-- Migration 057: Add reject_reason and original_amount columns to deposits
-- Enables editing deposit amount on approval (audited) and storing rejection reasons shown to users.

ALTER TABLE public.deposits
  ADD COLUMN IF NOT EXISTS reject_reason TEXT,
  ADD COLUMN IF NOT EXISTS original_amount NUMERIC(12,2);
